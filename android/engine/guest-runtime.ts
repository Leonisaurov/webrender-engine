import type { EngineScriptRuntime, RenderEngine } from '../../src/engine/engine';
import type { NetworkResponse } from '../../src/engine/network';
import { EngineEvent, dispatchEvent } from '../../src/engine/events/events';
import type { SchedulerBackend } from '../../src/engine/scheduler';
import { CanvasPath2D, CanvasRecorder, encodeCanvasPixelBytes } from './canvas-recorder';
import { traceSvgPathData } from '../../src/engine/svg/svgrender';
import {
  IDENTITY4, Matrix4, matrix4Multiply, matrix4Translation, parseLengthValue,
  parseTransformMatrix4, resolveCssPosition, resolveCssTransformOrigin, resolveLength,
} from '../../src/engine/css/values';
import { hasPreserved3DContext } from '../../src/engine/css/preserve-3d';
import { establishesFixedContainingBlock } from '../../src/engine/css/containing-block';
import { fontMetrics } from '../../src/engine/text/metrics';
import { DOM_MATRIX_API_SOURCE } from '../../src/engine/js/geometry';
import { NODE_TRAVERSAL_API_SOURCE } from '../../src/engine/js/traversal';
import { SELECTION_API_SOURCE } from '../../src/engine/js/selection';
import { dispatchDomTokenList, DOM_TOKEN_LIST_GUEST_FACADE_SOURCE } from '../../src/engine/js/shared/dom-token-list';

declare const __AURORA_JS1D_QUALIFICATION_ROUTE__: 'legacy' | 'shared';
import { supportsCondition, supportsDeclaration, supportsEngineDeclaration } from '../../src/engine/css/supports';
import { parseStylesheet } from '../../src/engine/css/parser';
import { HTMLParser } from '../../src/engine/html/parser';
import { androidHttpOrigin, resolveAndroidResourceUrl } from './http-origin';
import { parseSelectorList } from '../../src/engine/css/selector';
import { INITIAL_VALUES, SHORTHANDS, isComputationallyIndependentInitialValue, isSupportedPropertySyntax, propertySyntaxMatches } from '../../src/engine/css/cascade';
import {
  createMutationObserver,
  destroyMutationObserver,
  disconnectMutationObserver,
  observeMutations,
  takeMutationRecords,
  mutationObserverOwnership,
} from '../../src/engine/dom/mutation';

type GuestEval = (source: string, filename: string, module: boolean, origin: string) => unknown;
type GuestDispose = () => void;
type CanvasPixelReadback = (commandsJson: string, x: number, y: number, width: number, height: number,
  canvasWidth: number, canvasHeight: number) => string;
type AndroidFontBridge = {
  create(family: string, source: string, descriptors: Record<string, unknown>): number;
  startLoad(id: number): number;
  pollLoad(id: number, requestId: number): string | null;
  load(id: number): string;
  add(id: number): void;
  delete(id: number): boolean;
  size(): number;
  check(font: string): boolean;
  loadMatching(font: string): number;
  dispose(): void;
};
type EventListener = { id: number; type: string; callback: number; capture: boolean; once: boolean };
type AndroidFetchBridge = {
  start(url: string, method: string, requestOptions: string): number;
  poll(id: number): NetworkResponse | { __auroraError: string } | null;
  cancel(id: number): void;
};
type AndroidCryptoBridge = {
  randomBytes(length: number): string;
  digest(algorithm: string, base64Input: string): string;
};
type AndroidTextDecoderBridge = {
  canonicalize(label: string, fatal: boolean, ignoreBOM: boolean): string;
  decode(id: number, label: string, fatal: boolean, ignoreBOM: boolean,
    data: string, length: number, stream: boolean): string;
  release(id: number): void;
};
type AndroidImageDecodeBridge = {
  start(url: string, contentType: string, dataBase64: string, length: number): number;
  poll(id: number): NetworkResponse | { __auroraError: string } | null;
  cancel(id: number): void;
};
type AndroidStylesheetTextLoader = (
  url: string,
  requestContext: { signal?: AbortSignal; initiatorUrl?: string },
) => Promise<string | null>;
type AndroidStorageBridge = {
  load(origin: string, offset: number): { entries: Array<[string, string]>; nextOffset: number; done: boolean };
  set(origin: string, key: string, value: string): void;
  remove(origin: string, key: string): void;
  clear(origin: string): void;
};
type AndroidCryptoDigestTransfer = { algorithm: string; expectedBytes: number; receivedBytes: number; chunks: string[] };
type AndroidTextDecoderRecord = { label: string; fatal: boolean; ignoreBOM: boolean; decoder: TextDecoder };
type AndroidHtmlParseTransfer = { expectedChars: number; receivedChars: number; chunks: string[] };
type AndroidImageDecodeTransfer = {
  expectedLength: number; receivedLength: number; contentType: string; key: string;
  chunks: string[]; nativeId?: number;
};
type AndroidFetchRecord = {
  url: string; mode: string; origin: string; method: string; redirect: string; headers: Record<string, string>;
  requestBodyBase64: string; expectedRequestLength: number; expectedRequestEncodedLength: number;
  hasRequestBody: boolean; nativeId?: number;
  response?: Record<string, any>; bodyBase64?: string;
};
type AndroidCssReplacementRecord = {
  controller: AndroidCssReplacementController;
  state: 'pending' | 'fulfilled' | 'rejected';
  stage: string;
  loaderCalls: number;
  loaderResults: Array<{ nullResult: boolean; length: number; containsImport: boolean }>;
  error?: { message: string; name: string };
};
type AndroidCssReplacementController = { signal: { aborted: boolean }; abort(): void };
type CanvasPixelTransfer = {
  contextId: number; width: number; height: number; expectedLength: number;
  args: number[]; encoded: string;
};

const MAX_RPC_REQUEST_CHARS = 12 * 1024;
const MAX_RPC_RESPONSE_CHARS = 60 * 1024;
const MAX_DOM_STRING_CHARS = 8 * 1024;
const MAX_STYLESHEET_TEXT_CHARS = 256 * 1024;
const MAX_HTML_PARSE_CHARS = 256 * 1024;
const MAX_HTML_PARSE_CHUNK_CHARS = 4 * 1024;
const MAX_PARSED_HTML_NODES = 4_096;
const MAX_HTML_PARSE_TRANSFERS = 2;
const MAX_NODES = 8_192;
const MAX_PAGE_CANVASES = 8;
const MAX_PAGE_PATH2D_OBJECTS = 128;
const MAX_PAGE_PATH2D_SEGMENTS = 16_384;
const MAX_QUERY_RESULTS = 2_048;
const MAX_QUEUED_CALLBACKS = 256;
const CHARACTER_DATA_METHOD_NAMES = new Set(['appendData', 'deleteData', 'insertData', 'replaceData', 'substringData']);
const MAX_STORAGE_CHARS = 5 * 1024 * 1024;
const MAX_FETCH_BODY_BYTES = 512 * 1024;
const MAX_FETCH_BODY_BASE64_CHARS = Math.ceil(MAX_FETCH_BODY_BYTES / 3) * 4;
const MAX_CRYPTO_RANDOM_BYTES = 24_576;
const MAX_CRYPTO_DIGEST_BYTES = 512 * 1024;
const MAX_CRYPTO_DIGEST_CHUNK_BYTES = 8_190;
const MAX_TEXT_DECODER_BYTES = 512 * 1024;
const MAX_TEXT_DECODER_CHUNK_BYTES = 8_190;
const MAX_TEXT_DECODERS = 64;
const MAX_IMAGE_DECODE_BYTES = 512 * 1024;
const MAX_IMAGE_DECODE_CHUNK_BYTES = 8_190;
const MAX_IMAGE_DECODE_TRANSFERS = 2;
let nextNativeTextDecoderId = 1;
const CRYPTO_DIGEST_ALGORITHMS = new Set(['SHA-1', 'SHA-256', 'SHA-384', 'SHA-512']);
const MAX_FETCHES = 4;
const MAX_CSS_REPLACEMENTS = 4;
const MAX_CSS_REPLACEMENT_RECORDS = 8;
const MAX_FETCH_CHUNK_CHARS = 8 * 1024;
const MAX_FETCH_REQUEST_CHUNK_CHARS = 1_500;
const MAX_CANVAS_PIXEL_BYTES = 512 * 1024;
const COMPUTED_STYLE_PROPERTY_NAMES = [...new Set([
  ...Object.keys(INITIAL_VALUES), ...SHORTHANDS,
  'font-variant-numeric', 'word-wrap', 'backdrop-filter', 'clip-path',
])];
const localStorageByOrigin = new Map<string, Map<string, string>>();
const sessionStorageByOrigin = new Map<string, Map<string, string>>();
let sessionStorageChars = 0;
const browserHistory: { entries: string[]; index: number; states: Array<string | null> } = { entries: [], index: -1, states: [] };
let nextAndroidImageDecodeKey = 1;

const INTERSECTION_OBSERVER_SOURCE = String.raw`
  const observers = new Set();
  let targetCount = 0;
  const entryToken = {};
  const makeRect = (left, top, right, bottom) => {
    const rect = { x: left, y: top, left, top, right, bottom, width: Math.max(0, right - left), height: Math.max(0, bottom - top),
      toJSON() { return { x: this.x, y: this.y, left: this.left, top: this.top, right: this.right, bottom: this.bottom, width: this.width, height: this.height }; } };
    Object.defineProperty(rect, Symbol.toStringTag, { value: "DOMRectReadOnly" });
    return Object.freeze(rect);
  };
  const parseRootMargin = value => {
    const parts = String(value ?? "0px").trim().split(/\s+/);
    if (!parts.length || parts.length > 4 || parts.some(part => !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:px|%)$/i.test(part))) throw new SyntaxError("Invalid IntersectionObserver rootMargin");
    const expanded = parts.length === 1 ? [parts[0], parts[0], parts[0], parts[0]] : parts.length === 2 ? [parts[0], parts[1], parts[0], parts[1]] : parts.length === 3 ? [parts[0], parts[1], parts[2], parts[1]] : parts;
    return expanded.map(part => { const match = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))(px|%)$/i.exec(part); return { value: Number(match[1]), unit: match[2].toLowerCase() }; });
  };
  const elementRect = element => {
    const value = element.getBoundingClientRect();
    const left = Number(value.left ?? value.x) || 0, top = Number(value.top ?? value.y) || 0;
    const width = Math.max(0, Number(value.width) || 0), height = Math.max(0, Number(value.height) || 0);
    return { left, top, right: Number.isFinite(Number(value.right)) ? Number(value.right) : left + width,
      bottom: Number.isFinite(Number(value.bottom)) ? Number(value.bottom) : top + height, width, height };
  };
  const isWithinRoot = (root, target) => {
    if (root === target) return true;
    for (let current = target.parentElement; current; current = current.parentElement) if (current === root) return true;
    return false;
  };
  const clipsOverflow = value => ["hidden", "clip", "scroll", "auto", "overlay"].includes(String(value).trim().toLowerCase());
  const clipByOverflowAncestors = (target, root, bounds) => {
    let clipped = bounds;
    for (let ancestor = target.parentElement; ancestor; ancestor = ancestor.parentElement) {
      if (ancestor === root) break;
      const style = getComputedStyle(ancestor);
      const clipX = clipsOverflow(style.overflowX), clipY = clipsOverflow(style.overflowY);
      if (clipX || clipY) {
        const box = elementRect(ancestor);
        const clipLeft = box.left + (parseFloat(style.borderLeftWidth) || 0);
        const clipTop = box.top + (parseFloat(style.borderTopWidth) || 0);
        const clipRight = clipLeft + Math.max(0, Number(ancestor.clientWidth) || 0);
        const clipBottom = clipTop + Math.max(0, Number(ancestor.clientHeight) || 0);
        const left = clipX ? Math.max(clipped.left, clipLeft) : clipped.left;
        const top = clipY ? Math.max(clipped.top, clipTop) : clipped.top;
        const right = clipX ? Math.min(clipped.right, clipRight) : clipped.right;
        const bottom = clipY ? Math.min(clipped.bottom, clipBottom) : clipped.bottom;
        clipped = { left, top, right, bottom };
      }
    }
    return clipped;
  };
  const thresholdIndex = (thresholds, ratio) => { let index = 0; while (index < thresholds.length && ratio >= thresholds[index]) index++; return index; };
  class IntersectionObserverEntry {
    constructor(token, target, time, rootBounds, boundingClientRect, intersectionRect, isIntersecting, intersectionRatio) {
      if (token !== entryToken) throw new TypeError("Illegal constructor");
      this.target = target; this.time = time; this.rootBounds = rootBounds; this.boundingClientRect = boundingClientRect;
      this.intersectionRect = intersectionRect; this.isIntersecting = isIntersecting; this.intersectionRatio = intersectionRatio;
      Object.defineProperty(this, Symbol.toStringTag, { value: "IntersectionObserverEntry" }); Object.freeze(this);
    }
  }
  class IntersectionObserver {
    constructor(callback, options = {}) {
      if (typeof callback !== "function") throw new TypeError("IntersectionObserver callback must be a function");
      if (options == null) options = {};
      if (typeof options !== "object") throw new TypeError("IntersectionObserver options must be an object");
      const root = options.root ?? null;
      if (root !== null && (!Number.isSafeInteger(root.__auroraNodeId) || Number(root.nodeType) !== 1)) throw new TypeError("IntersectionObserver root must be an Element or null");
      const marginParts = parseRootMargin(options.rootMargin ?? "0px");
      const source = options.threshold ?? 0;
      const thresholds = (typeof source === "number" ? [source] : Array.from(source)).map(Number).sort((a, b) => a - b);
      if (!thresholds.length) thresholds.push(0);
      if (thresholds.some(value => !Number.isFinite(value) || value < 0 || value > 1)) throw new RangeError("IntersectionObserver thresholds must be between 0 and 1");
      this._callback = callback; this._root = root; this._margins = marginParts;
      this._rootMargin = marginParts.map(part => String(part.value) + part.unit).join(" ");
      this._thresholds = [...new Set(thresholds)]; this._targets = new Map(); this._records = []; this._deliveryTimer = 0;
    }
    get root() { return this._root; }
    get rootMargin() { return this._rootMargin; }
    get thresholds() { return this._thresholds.slice(); }
    observe(target) {
      if (!target || !Number.isSafeInteger(target.__auroraNodeId) || Number(target.nodeType) !== 1) throw new TypeError("IntersectionObserver.observe expects an Element");
      if (this._targets.has(target)) return;
      if (targetCount >= 256) throw new RangeError("Android pages are limited to 256 observed IntersectionObserver targets");
      if (!this._targets.size && observers.size >= 64) throw new RangeError("Android pages are limited to 64 active IntersectionObservers");
      this._targets.set(target, { initialized: false, threshold: -1, isIntersecting: false }); targetCount++;
      observers.add(this); rpc({ op: "intersection.observe" });
    }
    unobserve(target) {
      if (!this._targets.delete(target)) return;
      targetCount = Math.max(0, targetCount - 1); rpc({ op: "intersection.unobserve" });
      if (!this._targets.size) { observers.delete(this); if (this._deliveryTimer) clearTimeout(this._deliveryTimer); this._deliveryTimer = 0; this._records.length = 0; }
    }
    disconnect() { for (const target of [...this._targets.keys()]) this.unobserve(target); if (this._deliveryTimer) clearTimeout(this._deliveryTimer); this._deliveryTimer = 0; this._records.length = 0; }
    takeRecords() { const records = this._records; this._records = []; return records; }
  }
  Object.defineProperty(IntersectionObserver.prototype, Symbol.toStringTag, { value: "IntersectionObserver" });
  Object.defineProperty(IntersectionObserverEntry.prototype, Symbol.toStringTag, { value: "IntersectionObserverEntry" });
  Object.assign(globalThis, { IntersectionObserver, IntersectionObserverEntry });
  globalThis.__auroraDeliverIntersectionObservers = () => {
    for (const observer of [...observers]) {
      const viewport = observer.root ? elementRect(observer.root) : { left: 0, top: 0, right: Number(innerWidth) || 0, bottom: Number(innerHeight) || 0, width: Number(innerWidth) || 0, height: Number(innerHeight) || 0 };
      const offsets = observer._margins.map(part => part.unit === "%" ? part.value * viewport.width / 100 : part.value);
      const rootBounds = makeRect(viewport.left - offsets[3], viewport.top - offsets[0], viewport.right + offsets[1], viewport.bottom + offsets[2]);
      const entries = [];
      for (const [target, record] of observer._targets) {
        const bounds = elementRect(target);
        const rootLeft = Math.max(bounds.left, rootBounds.left), rootTop = Math.max(bounds.top, rootBounds.top);
        const rootRight = Math.min(bounds.right, rootBounds.right), rootBottom = Math.min(bounds.bottom, rootBounds.bottom);
        const clipped = clipByOverflowAncestors(target, observer.root, { left: rootLeft, top: rootTop, right: rootRight, bottom: rootBottom });
        const { left, top, right, bottom } = clipped;
        const isIntersecting = (!observer.root || isWithinRoot(observer.root, target)) && target.isConnected !== false && right >= left && bottom >= top;
        const intersectionRect = isIntersecting ? makeRect(left, top, right, bottom) : makeRect(0, 0, 0, 0);
        const area = bounds.width * bounds.height, intersectionArea = intersectionRect.width * intersectionRect.height;
        const ratio = area > 0 ? Math.max(0, Math.min(1, intersectionArea / area)) : isIntersecting ? 1 : 0;
        const index = thresholdIndex(observer._thresholds, ratio);
        if (!record.initialized || index !== record.threshold || isIntersecting !== record.isIntersecting) {
          record.initialized = true; record.threshold = index; record.isIntersecting = isIntersecting;
          entries.push(new IntersectionObserverEntry(entryToken, target, Number(performance.now()) || 0,
            rootBounds, makeRect(bounds.left, bounds.top, bounds.right, bounds.bottom), intersectionRect, isIntersecting, ratio));
        }
      }
      if (entries.length) {
        observer._records.push(...entries);
        if (!observer._deliveryTimer) {
          try {
            observer._deliveryTimer = setTimeout(() => {
              observer._deliveryTimer = 0;
              const pending = observer.takeRecords();
              if (pending.length) { try { observer._callback(pending, observer); } catch (error) { try { console.error(error); } catch {} } }
            }, 0);
          } catch (error) {
            const pending = observer.takeRecords();
            if (pending.length) { try { observer._callback(pending, observer); } catch (callbackError) { try { console.error(callbackError); } catch {} } }
          }
        }
      }
    }
  };
`;

const BOOTSTRAP = [
  '(() => {',
  '  class EventTarget {',
  '    constructor() { this._eventTargetListeners = new Map(); }',
  '    addEventListener(type, callback, options = false) { if (callback == null || typeof callback !== "function" && typeof callback.handleEvent !== "function") return; const key = String(type), capture = typeof options === "boolean" ? options : !!options?.capture, once = typeof options === "object" && !!options?.once, records = this._eventTargetListeners.get(key) || []; if (records.some(record => record.callback === callback && record.capture === capture)) return; records.push({ callback, capture, once }); this._eventTargetListeners.set(key, records); }',
  '    removeEventListener(type, callback, options = false) { const key = String(type), capture = typeof options === "boolean" ? options : !!options?.capture, records = this._eventTargetListeners.get(key) || []; this._eventTargetListeners.set(key, records.filter(record => record.callback !== callback || record.capture !== capture)); }',
  '    dispatchEvent(event) { if (!(event instanceof Event)) throw new TypeError("dispatchEvent expects an Event"); if (event.__auroraDispatching) throw new Error("Event is already being dispatched"); event.__auroraDispatching = true; event.target = this; event.currentTarget = this; event.eventPhase = 2; const invoke = callback => { try { if (typeof callback === "function") callback.call(this, event); else callback.handleEvent.call(callback, event); } catch (_) {} }; try { const handler = this["on" + event.type]; if (typeof handler === "function") invoke(handler); for (const record of [...(this._eventTargetListeners.get(event.type) || [])]) { if (event._immediateStopped) break; invoke(record.callback); if (record.once) this.removeEventListener(event.type, record.callback, record.capture); } return !event.defaultPrevented; } finally { event.currentTarget = null; event.eventPhase = 0; event.__auroraDispatching = false; } }',
  '  } Object.defineProperty(EventTarget.prototype, Symbol.toStringTag, { value: "EventTarget" });',
  '  const listeners = new Map();',
  '  const propertyListeners = new Map();',
  '  const timers = new Map();',
  '  const liveCollections = new Map();',
  '  const mutationObservers = new Map();',
  '  const mediaLists = new Map();',
  '  const canvasContexts = new Map();',
  '  const offscreenCanvasOwners = new Map();',
  '  const canvasGradients = new Map();',
  '  const canvasPatterns = new Map();',
  '  const nodeMethods = new Set(["appendChild", "insertBefore", "removeChild", "replaceChild", "remove", "contains", "hasChildNodes", "getRootNode", "isSameNode", "isEqualNode", "compareDocumentPosition", "lookupPrefix", "lookupNamespaceURI", "isDefaultNamespace", "getAttribute", "setAttribute", "removeAttribute", "hasAttribute", "getAttributeNames", "querySelector", "querySelectorAll", "getElementById", "createElement", "createElementNS", "createTextNode", "createComment", "createDocumentFragment", "getElementsByTagName", "getElementsByClassName", "getElementsByName", "focus", "blur", "click", "matches", "closest", "toggleAttribute", "hasAttributes", "setAttributeNS", "getAttributeNS", "hasAttributeNS", "removeAttributeNS", "insertAdjacentHTML", "insertAdjacentElement", "normalize", "cloneNode", "append", "prepend", "before", "after", "replaceWith", "replaceChildren", "reset", "submit", "requestSubmit", "getBoundingClientRect", "getClientRects", "scrollIntoView", "scrollTo", "scrollBy", "scroll", "setPointerCapture", "releasePointerCapture", "hasPointerCapture", "setSelectionRange", "select", "checkValidity", "reportValidity", "show", "showModal", "close", "getContext", "appendData", "deleteData", "insertData", "replaceData", "substringData", "splitText"]);',
  '  class Node extends EventTarget { constructor() { super(); throw new TypeError("Illegal constructor"); } static [Symbol.hasInstance](value) { return !!value && Number.isInteger(Number(value.nodeType)) && (this === Node || this.nodeType === undefined || Number(value.nodeType) === this.nodeType); } }',
  '  for (const [name, value] of Object.entries({ ELEMENT_NODE: 1, ATTRIBUTE_NODE: 2, TEXT_NODE: 3, CDATA_SECTION_NODE: 4, ENTITY_REFERENCE_NODE: 5, ENTITY_NODE: 6, PROCESSING_INSTRUCTION_NODE: 7, COMMENT_NODE: 8, DOCUMENT_NODE: 9, DOCUMENT_TYPE_NODE: 10, DOCUMENT_FRAGMENT_NODE: 11, NOTATION_NODE: 12, DOCUMENT_POSITION_DISCONNECTED: 1, DOCUMENT_POSITION_PRECEDING: 2, DOCUMENT_POSITION_FOLLOWING: 4, DOCUMENT_POSITION_CONTAINS: 8, DOCUMENT_POSITION_CONTAINED_BY: 16, DOCUMENT_POSITION_IMPLEMENTATION_SPECIFIC: 32 })) { Object.defineProperty(Node, name, { value }); Object.defineProperty(Node.prototype, name, { value }); }',
  '  class Element extends Node { static nodeType = 1; } class HTMLElement extends Element { static [Symbol.hasInstance](value) { return Number(value?.nodeType) === 1 && value.namespaceURI === "http://www.w3.org/1999/xhtml"; } } class SVGElement extends Element { static [Symbol.hasInstance](value) { return Number(value?.nodeType) === 1 && value.namespaceURI === "http://www.w3.org/2000/svg"; } } class MathMLElement extends Element { static [Symbol.hasInstance](value) { return Number(value?.nodeType) === 1 && value.namespaceURI === "http://www.w3.org/1998/Math/MathML"; } }',
  '  const htmlInterfaceTags = Object.freeze({ HTMLFormElement: ["form"], HTMLInputElement: ["input"], HTMLButtonElement: ["button"], HTMLTextAreaElement: ["textarea"], HTMLSelectElement: ["select"], HTMLOptionElement: ["option"], HTMLOptGroupElement: ["optgroup"], HTMLFieldSetElement: ["fieldset"], HTMLLabelElement: ["label"], HTMLAnchorElement: ["a"], HTMLImageElement: ["img"], HTMLCanvasElement: ["canvas"], HTMLScriptElement: ["script"], HTMLLinkElement: ["link"], HTMLStyleElement: ["style"], HTMLBodyElement: ["body"], HTMLHeadElement: ["head"], HTMLHtmlElement: ["html"], HTMLDivElement: ["div"], HTMLSpanElement: ["span"], HTMLParagraphElement: ["p"] });',
  '  const htmlInterfaceGlobals = Object.fromEntries(Object.entries(htmlInterfaceTags).map(([name, tags]) => { const Interface = class extends HTMLElement { static [Symbol.hasInstance](value) { return this.prototype.isPrototypeOf(value) || Number(value?.nodeType) === 1 && value.namespaceURI === "http://www.w3.org/1999/xhtml" && tags.includes(value.localName); } }; Object.defineProperty(Interface, "name", { value: name }); Object.defineProperty(Interface.prototype, Symbol.toStringTag, { value: name }); return [name, Interface]; }));',
  '  const htmlPrototypeByTag = new Map(Object.entries(htmlInterfaceTags).flatMap(([name, tags]) => tags.map(tag => [tag, htmlInterfaceGlobals[name].prototype]))); const htmlInterfaceNameByTag = new Map(Object.entries(htmlInterfaceTags).flatMap(([name, tags]) => tags.map(tag => [tag, name])));',
  '  class CharacterData extends Node { static [Symbol.hasInstance](value) { return [3, 8].includes(Number(value?.nodeType)); } } class Text extends CharacterData { static nodeType = 3; } class Comment extends CharacterData { static nodeType = 8; } class Document extends Node { static nodeType = 9; } class HTMLDocument extends Document {} class DocumentType extends Node { static nodeType = 10; } class DocumentFragment extends Node { static nodeType = 11; }',
  '  const collectionIndex = value => { const number = Number(value); return !Number.isFinite(number) || number === 0 ? 0 : Math.trunc(number) >>> 0; };',
  '  class DOMCollectionBase { constructor() { throw new TypeError("Illegal constructor"); } get length() { return this._items.length; } item(index) { return this._items[collectionIndex(index)] ?? null; } entries() { return this._items.entries(); } keys() { return this._items.keys(); } values() { return this._items.values(); } [Symbol.iterator]() { return this.values(); } }',
  '  class NodeList extends DOMCollectionBase { forEach(callback, thisArg) { this._items.forEach(callback, thisArg); } } Object.defineProperty(NodeList.prototype, Symbol.toStringTag, { value: "NodeList" });',
  '  class HTMLCollection extends DOMCollectionBase { namedItem(name) { const key = String(name); return this._items.find(item => item.id === key || item.getAttribute("name") === key) ?? null; } } Object.defineProperty(HTMLCollection.prototype, Symbol.toStringTag, { value: "HTMLCollection" });',
  '  class CSSStyleSheetList { constructor() { throw new TypeError("Illegal constructor"); } } Object.defineProperty(CSSStyleSheetList.prototype, Symbol.toStringTag, { value: "StyleSheetList" });',
  '  class CSSRuleList { constructor() { throw new TypeError("Illegal constructor"); } } Object.defineProperty(CSSRuleList.prototype, Symbol.toStringTag, { value: "CSSRuleList" });',
  '  class CSSRule { constructor() { throw new TypeError("Illegal constructor"); } } Object.defineProperty(CSSRule.prototype, Symbol.toStringTag, { value: "CSSRule" }); for (const [name, value] of Object.entries({ STYLE_RULE: 1, IMPORT_RULE: 3, FONT_FACE_RULE: 5, KEYFRAMES_RULE: 7, KEYFRAME_RULE: 8, UNKNOWN_RULE: 0 })) { Object.defineProperty(CSSRule, name, { value }); Object.defineProperty(CSSRule.prototype, name, { value }); }',
  '  class CSSStyleRule extends CSSRule {} class CSSImportRule extends CSSRule {} class CSSFontFaceRule extends CSSRule {} class CSSKeyframesRule extends CSSRule {} class CSSKeyframeRule extends CSSRule {} class CSSStyleSheet { constructor() { throw new TypeError("Illegal constructor"); } } class MediaList { constructor() { throw new TypeError("Illegal constructor"); } }',
  '  Object.defineProperty(CSSStyleRule.prototype, Symbol.toStringTag, { value: "CSSStyleRule" }); Object.defineProperty(CSSImportRule.prototype, Symbol.toStringTag, { value: "CSSImportRule" }); Object.defineProperty(CSSFontFaceRule.prototype, Symbol.toStringTag, { value: "CSSFontFaceRule" }); Object.defineProperty(CSSKeyframesRule.prototype, Symbol.toStringTag, { value: "CSSKeyframesRule" }); Object.defineProperty(CSSKeyframeRule.prototype, Symbol.toStringTag, { value: "CSSKeyframeRule" }); Object.defineProperty(CSSStyleSheet.prototype, Symbol.toStringTag, { value: "CSSStyleSheet" });',
  '  class HTMLOptionsCollection extends HTMLCollection { get selectedIndex() { return node(this._ownerNodeId).selectedIndex; } set selectedIndex(value) { node(this._ownerNodeId).selectedIndex = value; } add(...args) { return node(this._ownerNodeId).add(...args); } remove(index) { return node(this._ownerNodeId).remove(index); } } Object.defineProperty(HTMLOptionsCollection.prototype, Symbol.toStringTag, { value: "HTMLOptionsCollection" });',
  '  class RadioNodeList extends NodeList { get value() { const checked = this._items.find(item => item.localName === "input" && item.type === "radio" && item.checked); return checked ? checked.value : ""; } set value(value) { const key = String(value); const match = this._items.find(item => item.localName === "input" && item.type === "radio" && item.value === key); if (match) { for (const item of this._items) if (item.localName === "input" && item.type === "radio") item.checked = false; match.checked = true; } } } Object.defineProperty(RadioNodeList.prototype, Symbol.toStringTag, { value: "RadioNodeList" });',
  '  class HTMLFormControlsCollection extends HTMLCollection { namedItem(name) { const key = String(name); const byId = this._items.find(item => item.id === key); if (byId) return byId; const matches = this._items.filter(item => item.getAttribute("name") === key); if (matches.length < 2) return matches[0] ?? null; return makeCollection([], "NodeList", { id: this._ownerNodeId, key: "formControlsNamedItem", query: key }); } } Object.defineProperty(HTMLFormControlsCollection.prototype, Symbol.toStringTag, { value: "HTMLFormControlsCollection" });',
  '  class Attr { constructor() { throw new TypeError("Illegal constructor"); } } Object.defineProperty(Attr.prototype, Symbol.toStringTag, { value: "Attr" });',
  '  class NamedNodeMap { constructor() { throw new TypeError("Illegal constructor"); } get length() { return this._owner.getAttributeNames().length; } item(index) { const name = this._owner.getAttributeNames()[collectionIndex(index)]; return name === undefined ? null : this.getNamedItem(name); } getNamedItem(name) { const requested = String(name); const key = this._owner.getAttributeNames().find(attributeName => attributeName === requested); if (key === undefined) return null; const attr = Object.create(Attr.prototype); Object.defineProperties(attr, { name: { enumerable: true, value: key }, nodeName: { enumerable: true, value: key }, localName: { enumerable: true, value: key.includes(":") ? key.slice(key.indexOf(":") + 1) : key }, prefix: { enumerable: true, value: key.includes(":") ? key.slice(0, key.indexOf(":")) : null }, namespaceURI: { enumerable: true, value: null }, nodeType: { enumerable: true, value: Node.ATTRIBUTE_NODE }, ownerElement: { enumerable: true, value: this._owner }, specified: { enumerable: true, value: true }, value: { enumerable: true, get: () => this._owner.getAttribute(key) ?? "", set: value => this._owner.setAttribute(key, String(value)) } }); return attr; } } Object.defineProperty(NamedNodeMap.prototype, Symbol.toStringTag, { value: "NamedNodeMap" });',
  '  const attributeMaps = new WeakMap(); function namedNodeMap(owner) { if (attributeMaps.has(owner)) return attributeMaps.get(owner); const target = Object.create(NamedNodeMap.prototype); Object.defineProperty(target, "_owner", { value: owner }); const map = new Proxy(target, { get(object, key, receiver) { if (typeof key === "string" && /^(0|[1-9]\\d*)$/.test(key)) return object.item(Number(key)) ?? undefined; return Reflect.get(object, key, receiver); }, has(object, key) { if (typeof key === "string" && /^(0|[1-9]\\d*)$/.test(key)) return Number(key) < object.length; return Reflect.has(object, key); }, ownKeys(object) { return Array.from({ length: object.length }, (_value, index) => String(index)).concat(Reflect.ownKeys(object)); }, getOwnPropertyDescriptor(object, key) { if (typeof key === "string" && /^(0|[1-9]\\d*)$/.test(key)) { const index = Number(key); return index < object.length ? { configurable: true, enumerable: true, value: object.item(index), writable: false } : undefined; } return Reflect.getOwnPropertyDescriptor(object, key); } }); attributeMaps.set(owner, map); return map; }',
  '  function makeCollection(items, kind, source) { const cacheKey = source ? JSON.stringify([kind, source.id, source.key, source.query ?? null]) : null; if (cacheKey && liveCollections.has(cacheKey)) return liveCollections.get(cacheKey); const Class = source?.key === "options" ? HTMLOptionsCollection : source?.key === "elements" ? HTMLFormControlsCollection : source?.key === "formControlsNamedItem" ? RadioNodeList : kind === "HTMLCollection" ? HTMLCollection : NodeList; const target = Object.create(Class.prototype); Object.defineProperty(target, "_items", { get() { return source ? rpc({ op: "collection.get", id: source.id, key: source.key, query: source.query }) : items; }, configurable: true }); if (source?.key === "options" || source?.key === "elements" || source?.key === "formControlsNamedItem") Object.defineProperty(target, "_ownerNodeId", { value: source.id }); const collection = new Proxy(target, { get(object, key, receiver) { if (typeof key === "string" && /^(0|[1-9]\\d*)$/.test(key)) return object._items[Number(key)]; if (kind === "HTMLCollection" && typeof key === "string" && !Reflect.has(object, key)) return object.namedItem(key) ?? undefined; return Reflect.get(object, key, receiver); }, has(object, key) { if (typeof key === "string" && /^(0|[1-9]\\d*)$/.test(key)) return Number(key) < object._items.length; return Reflect.has(object, key) || kind === "HTMLCollection" && typeof key === "string" && object.namedItem(key) !== null; }, ownKeys(object) { return [...object._items.keys()].map(String).concat(Reflect.ownKeys(object)); }, getOwnPropertyDescriptor(object, key) { if (typeof key === "string" && /^(0|[1-9]\\d*)$/.test(key)) { const index = Number(key); return index < object._items.length ? { configurable: true, enumerable: true, value: object._items[index], writable: false } : undefined; } return Reflect.getOwnPropertyDescriptor(object, key); }, set(object, key, value, receiver) { let prototype = Object.getPrototypeOf(object); while (prototype) { const descriptor = Object.getOwnPropertyDescriptor(prototype, key); if (descriptor) return typeof descriptor.set === "function" ? Reflect.set(object, key, value, receiver) : false; prototype = Object.getPrototypeOf(prototype); } return false; } }); if (cacheKey) { liveCollections.set(cacheKey, collection); if (liveCollections.size > 128) liveCollections.delete(liveCollections.keys().next().value); } return collection; }',
  '  Object.defineProperty(MediaList.prototype, Symbol.toStringTag, { value: "MediaList" }); Object.assign(globalThis, { Node, Element, HTMLElement, SVGElement, MathMLElement, CharacterData, Text, Comment, Attr, Document, HTMLDocument, DocumentType, DocumentFragment, NodeList, RadioNodeList, HTMLCollection, NamedNodeMap, HTMLOptionsCollection, HTMLFormControlsCollection, CSSStyleSheetList, CSSRuleList, CSSRule, CSSStyleRule, CSSImportRule, CSSFontFaceRule, CSSKeyframesRule, CSSKeyframeRule, CSSStyleSheet, MediaList }, htmlInterfaceGlobals);',
  '  Object.defineProperties(htmlInterfaceGlobals.HTMLSelectElement.prototype, { type: { configurable: true, get() { return this.multiple ? "select-multiple" : "select-one"; } }, length: { configurable: true, get() { return this.options.length; }, set(value) { const length = Number(value); if (!Number.isFinite(length) || length < 0 || length > 10000) throw new RangeError("Invalid select length"); const target = Math.trunc(length); while (this.options.length < target) this.appendChild(new Option()); while (this.options.length > target) this.options.item(this.options.length - 1).remove(); } } });',
  '  Object.defineProperties(htmlInterfaceGlobals.HTMLOptionElement.prototype, { text: { configurable: true, get() { return String(this.textContent ?? "").trim().replace(/\\s+/g, " "); }, set(value) { this.textContent = String(value); } }, label: { configurable: true, get() { return this.getAttribute("label") ?? this.text; }, set(value) { this.setAttribute("label", String(value)); } } });',
  '  Object.defineProperty(htmlInterfaceGlobals.HTMLSelectElement.prototype, "add", { configurable: true, value(element, before = null) { if (!element || !Number.isSafeInteger(element.__auroraNodeId) || !["option", "optgroup"].includes(element.localName)) throw new TypeError("select.add expects an option or optgroup node"); let reference = before; if (typeof before === "number") reference = before < 0 ? null : this.options.item(Math.trunc(before)); if (reference != null && !Array.from(this.children).includes(reference)) throw new TypeError("The reference node does not belong to this select"); if (reference == null) this.appendChild(element); else this.insertBefore(element, reference); } });',
  '  Object.defineProperty(htmlInterfaceGlobals.HTMLSelectElement.prototype, "remove", { configurable: true, value(index) { if (arguments.length === 0) return Node.prototype.remove.call(this); const option = this.options.item(Number(index)); if (option) option.remove(); } });',
  '  function Option(text = "", value, defaultSelected = false, selected = defaultSelected) { const option = document.createElement("option"); option.text = String(text); if (value !== undefined) option.value = String(value); option.defaultSelected = !!defaultSelected; if (selected || defaultSelected) option.selected = !!selected; return option; } Object.defineProperty(Option, "name", { value: "Option" }); Option.prototype = htmlInterfaceGlobals.HTMLOptionElement.prototype; globalThis.Option = Option;',
  '  const nodeCoreMethods = ["appendChild", "insertBefore", "removeChild", "replaceChild", "remove", "contains", "hasChildNodes", "getRootNode", "isSameNode", "isEqualNode", "compareDocumentPosition", "lookupPrefix", "lookupNamespaceURI", "isDefaultNamespace", "normalize", "cloneNode"]; for (const method of nodeCoreMethods) Object.defineProperty(Node.prototype, method, { configurable: true, value(...args) { const id = Number(this && this.__auroraNodeId); if (!Number.isSafeInteger(id)) throw new TypeError("Illegal Node receiver"); return nodeCall(id, method)(...args); } });',
  '  const nodeCharacterDataMethods = new Set(["appendData", "deleteData", "insertData", "replaceData", "substringData"]);',
  '  const nodeFacadeMethods = new Set([...nodeMethods].filter(method => !nodeCharacterDataMethods.has(method) && method !== "splitText").concat(["addEventListener", "removeEventListener", "dispatchEvent"]));',
  '  let nextListener = 1;',
  '  const rpc = request => {',
  '    const raw = __auroraGuestRpc(JSON.stringify(request));',
  '    const result = JSON.parse(raw);',
  '    if (result && result.__auroraError) throw Object.assign(new Error(result.__auroraError), { name: result.__auroraErrorName || "Error" });',
  '    return decode(result);',
  '  };',
  '  const decode = value => {',
  '    if (Array.isArray(value)) { const result = value.map(decode); Object.defineProperty(result, "item", { value(index) { return result[Number(index)] ?? null; }, configurable: true }); return result; }',
  '    if (!value || typeof value !== "object") return value;',
  '    if ((value.auroraCollection === "NodeList" || value.auroraCollection === "HTMLCollection") && Array.isArray(value.items)) return makeCollection(value.items.map(decode), value.auroraCollection, Number.isSafeInteger(value.sourceNode) && typeof value.sourceKey === "string" ? { id: value.sourceNode, key: value.sourceKey, query: value.sourceQuery } : null);',
  '    if (typeof value.__auroraNode === "number") return node(value.__auroraNode);',
  '    if (value.__auroraCssList === "styleSheets") return cssSheetList();',
  '    if (typeof value.__auroraCssSheet === "number") return cssSheet(value.__auroraCssSheet);',
  '    if (typeof value.__auroraCssMediaList === "number") return cssMediaList(value.__auroraCssMediaList);',
  '    if (typeof value.__auroraCssRule === "number") return cssRule(value.__auroraCssRule, value.kind);',
  '    if (typeof value.__auroraCssRuleStyle === "number") return cssRuleStyle(value.__auroraCssRuleStyle);',
  '    if (typeof value.__auroraStyle === "number") return style(value.__auroraStyle);',
  '    if (typeof value.__auroraClassList === "number") return classList(value.__auroraClassList);',
  '    if (value.__auroraWindow === true) return globalThis;',
  '    if (value.__auroraImageData === true) return new ImageData(decodePixelData(value.dataBase64, Number(value.width) * Number(value.height) * 4), Number(value.width), Number(value.height));',
  '    if (typeof value.__auroraMedia === "number") return mediaLists.get(value.__auroraMedia);',
  '    if (typeof value.__auroraCanvasContext === "number") return canvasContext(value.__auroraCanvasContext);',
  '    if (typeof value.__auroraGradient === "number") return canvasGradient(value.__auroraGradient);',
  '    if (typeof value.__auroraPattern === "number") return canvasPattern(value.__auroraPattern);',
  '    return value;',
  '  };',
  '  const cssSheets = new Map(), cssRules = new Map(), cssStyles = new Map(), cssLists = new Map(), cssMediaLists = new Map();',
  '  function makeCssList(id, kind) { const cacheKey = kind + ":" + (id ?? 0); if (cssLists.has(cacheKey)) return cssLists.get(cacheKey); const Class = kind === "styleSheets" ? CSSStyleSheetList : CSSRuleList; const target = Object.create(Class.prototype); const length = () => rpc({ op: "cssom.list.get", id: id ?? 0, kind, key: "length" }); const item = index => rpc({ op: "cssom.list.item", id: id ?? 0, kind, index: Number(index) }); Object.defineProperties(target, { length: { get: length }, item: { value(index) { const n = collectionIndex(index); return n < length() ? item(n) : null; } }, [Symbol.iterator]: { value: function* () { for (let i = 0, n = length(); i < n; i++) yield item(i); } } }); const list = new Proxy(target, { get(object, key, receiver) { if (typeof key === "string" && /^(0|[1-9]\\d*)$/.test(key)) return Number(key) < length() ? item(Number(key)) : undefined; return Reflect.get(object, key, receiver); }, has(object, key) { if (typeof key === "string" && /^(0|[1-9]\\d*)$/.test(key)) return Number(key) < length(); return Reflect.has(object, key); }, ownKeys(object) { return Array.from({ length: length() }, (_value, index) => String(index)).concat(Reflect.ownKeys(object)); }, getOwnPropertyDescriptor(object, key) { if (typeof key === "string" && /^(0|[1-9]\\d*)$/.test(key)) { const index = Number(key); return index < length() ? { configurable: true, enumerable: true, value: item(index), writable: false } : undefined; } return Reflect.getOwnPropertyDescriptor(object, key); } }); cssLists.set(cacheKey, list); return list; }',
  '  function cssSheetList() { return makeCssList(0, "styleSheets"); }',
  '  function cssMediaList(id) { if (cssMediaLists.has(id)) return cssMediaLists.get(id); const target = Object.create(MediaList.prototype); const mediaText = () => rpc({ op: "cssom.media.get", id, key: "mediaText" }); const length = () => rpc({ op: "cssom.media.get", id, key: "length" }); const item = index => rpc({ op: "cssom.media.item", id, index: Number(index) }); const list = new Proxy(target, { get(object, key, receiver) { if (key === Symbol.toStringTag) return "MediaList"; if (key === "mediaText") return mediaText(); if (key === "length") return length(); if (key === "item") return index => item(collectionIndex(index)); if (key === "appendMedium" || key === "deleteMedium") return (...args) => { if (!args.length) throw new TypeError("MediaList method requires a medium"); rpc({ op: "cssom.media.call", id, method: String(key), medium: String(args[0]) }); }; if (key === Symbol.iterator) return function* () { for (let i = 0, n = length(); i < n; i++) yield item(i); }; if (key === "toString") return () => mediaText(); if (typeof key === "string" && /^(0|[1-9]\\d*)$/.test(key)) return Number(key) < length() ? item(Number(key)) : undefined; return Reflect.get(object, key, receiver); }, set(_object, key, value) { if (key === "mediaText") { rpc({ op: "cssom.media.set", id, value: String(value) }); return true; } return false; }, has(object, key) { if (key === "mediaText" || key === "length" || key === "item" || key === "appendMedium" || key === "deleteMedium") return true; if (typeof key === "string" && /^(0|[1-9]\\d*)$/.test(key)) return Number(key) < length(); return Reflect.has(object, key); }, ownKeys(object) { return Array.from({ length: length() }, (_value, index) => String(index)).concat(["mediaText", "length"]); }, getOwnPropertyDescriptor(object, key) { if (typeof key === "string" && /^(0|[1-9]\\d*)$/.test(key)) { const index = Number(key); return index < length() ? { configurable: true, enumerable: true, value: item(index), writable: false } : undefined; } if (key === "mediaText") return { configurable: true, enumerable: true, value: mediaText(), writable: true }; return Reflect.getOwnPropertyDescriptor(object, key); } }); cssMediaLists.set(id, list); return list; }',
  '  function cssSheet(id) { if (cssSheets.has(id)) return cssSheets.get(id); const target = Object.create(CSSStyleSheet.prototype); Object.defineProperty(target, "__auroraCssSheetId", { value: id }); const proxy = new Proxy(target, { get(object, key, receiver) { if (key === "__auroraCssSheetId") return id; if (key === "cssRules" || key === "rules") return makeCssList(id, "rules"); if (key === "insertRule" || key === "deleteRule") return (...args) => { const result = rpc({ op: "cssom.sheet.call", id, method: String(key), args }); if (key === "insertRule") loadBlobCssImages(args[0]); return result; }; if (key === "replaceSync") return (...args) => { if (!args.length) throw new TypeError("CSSStyleSheet.replaceSync requires stylesheet text"); const result = rpc({ op: "cssom.sheet.call", id, method: "replaceSync", args: [String(args[0])] }); loadBlobCssImages(String(args[0])); return result; }; if (key === "replace") return (...args) => Promise.resolve().then(() => { if (!args.length) throw new TypeError("CSSStyleSheet.replace requires stylesheet text"); const cssText = String(args[0]); const taskId = rpc({ op: "cssom.sheet.replace.start", id, cssText }); loadBlobCssImages(cssText); return new Promise((resolve, reject) => { let attempts = 0; const poll = () => { try { const result = rpc({ op: "cssom.sheet.replace.poll", taskId }); if (result === null) { if (++attempts > 1200) throw new Error("Android stylesheet replacement timed out"); setTimeout(poll, 25); return; } rpc({ op: "cssom.sheet.replace.release", taskId }); if (result.error) { const error = new Error(result.error.message); error.name = result.error.name || "Error"; reject(error); } else resolve(receiver); } catch (error) { try { rpc({ op: "cssom.sheet.replace.release", taskId }); } catch {} reject(error); } }; try { setTimeout(poll, 0); } catch (error) { try { rpc({ op: "cssom.sheet.replace.release", taskId }); } catch {} reject(error); } }); }); if (key === Symbol.toStringTag) return "CSSStyleSheet"; if (key === "then") return undefined; if (key === "parentStyleSheet") return null; return rpc({ op: "cssom.object.get", id, key: String(key) }); }, set(_object, key, value) { if (key === "disabled") return rpc({ op: "cssom.object.set", id, key: "disabled", value: !!value }); return false; }, has(_object, key) { return ["type", "href", "ownerNode", "parentStyleSheet", "title", "media", "disabled", "cssRules", "rules", "insertRule", "deleteRule", "replace", "replaceSync"].includes(String(key)); } }); cssSheets.set(id, proxy); return proxy; }',
  '  function cssRule(id, kind) { if (cssRules.has(id)) return cssRules.get(id); const types = { style: CSSStyleRule, import: CSSImportRule, fontFace: CSSFontFaceRule, keyframes: CSSKeyframesRule, keyframe: CSSKeyframeRule, unknown: CSSRule }; const Class = types[kind] ?? CSSRule; const target = Object.create(Class.prototype); Object.defineProperty(target, "__auroraCssRuleId", { value: id }); const proxy = new Proxy(target, { get(object, key, receiver) { if (key === "__auroraCssRuleId") return id; if (key === "style" && ["style", "fontFace", "keyframe"].includes(kind)) return cssRuleStyle(id); if (key === "cssRules" && kind === "keyframes") return makeCssList(id, "frames"); if (kind === "keyframes" && ["appendRule", "deleteRule", "findRule"].includes(String(key))) return (...args) => rpc({ op: "cssom.keyframes.call", id, method: String(key), args }); if (key === "parentRule") return rpc({ op: "cssom.object.get", id, key: "parentRule" }); if (key === "parentStyleSheet") return rpc({ op: "cssom.object.get", id, key: "parentStyleSheet" }); if (key === Symbol.toStringTag) return ({ style: "CSSStyleRule", import: "CSSImportRule", fontFace: "CSSFontFaceRule", keyframes: "CSSKeyframesRule", keyframe: "CSSKeyframeRule" })[kind] ?? "CSSRule"; if (key === "then") return undefined; return rpc({ op: "cssom.object.get", id, key: String(key) }); }, set(_object, key, value) { if (kind === "style" && key === "selectorText" || kind === "keyframe" && key === "keyText") return rpc({ op: "cssom.object.set", id, key: String(key), value: String(value) }); return false; }, has(_object, key) { return ["type", "cssText", "parentRule", "parentStyleSheet", "selectorText", "style", "href", "name", "keyText", "cssRules"].includes(String(key)) || kind === "keyframes" && ["appendRule", "deleteRule", "findRule"].includes(String(key)); } }); cssRules.set(id, proxy); return proxy; }',
  '  function cssRuleStyle(id) {',
  '    if (cssStyles.has(id)) return cssStyles.get(id);',
  '    const call = (method, args = []) => rpc({ op: "cssom.ruleStyle.call", id, method, args });',
  '    const proxy = new Proxy(Object.create(null), {',
  '      get(_object, key) {',
  '        if (key === Symbol.toStringTag) return "CSSStyleDeclaration";',
  '        if (key === "cssText" || key === "length") return rpc({ op: "cssom.ruleStyle.get", id, key: String(key) });',
  '        if (key === "item") return index => call("item", [Number(index)]);',
  '        if (key === "getPropertyValue" || key === "getPropertyPriority") return name => call(String(key), [String(name)]);',
  '        if (key === "setProperty") return (name, value, priority = "") => { const text = value == null ? "" : String(value); const result = call("setProperty", [String(name), text, String(priority)]); loadBlobCssImages(text); return result; };',
  '        if (key === "removeProperty") return name => call("removeProperty", [String(name)]);',
  '        if (key === "toString") return () => rpc({ op: "cssom.ruleStyle.get", id, key: "cssText" });',
  '        if (typeof key === "string" && /^(0|[1-9]\\d*)$/.test(key)) return call("item", [Number(key)]) || undefined;',
  '        if (typeof key === "string") return call("getPropertyValue", [camelToCss(key)]);',
  '        return undefined;',
  '      },',
  '      set(_object, key, value) { if (key === "cssText") { const text = String(value ?? ""); call("setCssText", [text]); loadBlobCssImages(text); return true; } if (typeof key !== "string" || ["length", "item", "getPropertyValue", "getPropertyPriority", "setProperty", "removeProperty", "toString"].includes(key)) return false; const text = String(value); call("setProperty", [camelToCss(key), text]); loadBlobCssImages(text); return true; },',
  '      ownKeys() { const length = rpc({ op: "cssom.ruleStyle.get", id, key: "length" }); return Array.from({ length }, (_value, index) => String(index)); },',
  '      getOwnPropertyDescriptor(_object, key) { if (typeof key === "string" && /^(0|[1-9]\\d*)$/.test(key)) { const length = rpc({ op: "cssom.ruleStyle.get", id, key: "length" }); const index = Number(key); return index < length ? { configurable: true, enumerable: true, value: call("item", [index]), writable: false } : undefined; } return undefined; },',
  '      has(_object, key) { if (typeof key === "string" && /^(0|[1-9]\\d*)$/.test(key)) return Number(key) < rpc({ op: "cssom.ruleStyle.get", id, key: "length" }); return ["cssText", "length", "item", "getPropertyValue", "getPropertyPriority", "setProperty", "removeProperty"].includes(String(key)); }',
  '    });',
  '    cssStyles.set(id, proxy); return proxy;',
  '  }',
  '  const encode = value => {',
  '    if (value && Number.isSafeInteger(value.__auroraNodeId)) return { __auroraNode: value.__auroraNodeId };',
  '    if (value && Number.isSafeInteger(value.__auroraOffscreenCanvasId)) return { __auroraNode: value.__auroraOffscreenCanvasId };',
  '    if (value && imageBitmapState.has(value)) { const state = imageBitmapState.get(value); if (state.closed || !state.canvas) throw new DOMException("The ImageBitmap is closed", "InvalidStateError"); return { __auroraNode: state.canvas.__auroraNodeId }; }',
  '    if (value && Number.isSafeInteger(value.__auroraGradientId)) return { __auroraGradient: value.__auroraGradientId };',
  '    if (value && Number.isSafeInteger(value.__auroraPatternId)) return { __auroraPattern: value.__auroraPatternId };',
  '    if (value && Number.isSafeInteger(value.__auroraPath2DId)) return { __auroraCanvasPath: value.__auroraPath2DId };',
  '    if (Array.isArray(value)) return value.map(encode);',
  '    if (value === undefined) return null;',
  '    if (value == null || ["string", "number", "boolean"].includes(typeof value)) return value;',
  '    if (typeof value === "object") { const result = Object.create(null); for (const key of Object.keys(value).slice(0, 64)) { const item = value[key]; if (typeof item !== "function" && typeof item !== "symbol") result[key] = encode(item); } return result; }',
  '    return String(value);',
  '  };',
  '  const nodeCache = new Map();',
  '  let documentProxy = null;',
  '  let documentId = 0;',
  '  function documentNodeId() { if (!documentId) documentId = rpc({ op: "document.get", key: "__auroraNodeId" }); return documentId; }',
  '  function nodePrototype(id) { const type = Number(rpc({ op: "node.get", id, key: "nodeType" })); if (type === 1) { const namespace = rpc({ op: "node.get", id, key: "namespaceURI" }); if (namespace === "http://www.w3.org/1999/xhtml") { const tag = String(rpc({ op: "node.get", id, key: "localName" })); return htmlPrototypeByTag.get(tag) ?? HTMLElement.prototype; } return namespace === "http://www.w3.org/2000/svg" ? SVGElement.prototype : namespace === "http://www.w3.org/1998/Math/MathML" ? MathMLElement.prototype : Element.prototype; } if (type === 3) return Text.prototype; if (type === 8) return Comment.prototype; if (type === 9) return HTMLDocument.prototype; if (type === 10) return DocumentType.prototype; if (type === 11) return DocumentFragment.prototype; return Node.prototype; }',
  '  function node(id) {',
  '    if (documentProxy && id === documentNodeId()) return documentProxy;',
  '    if (nodeCache.has(id)) return nodeCache.get(id);',
  '    const target = Object.create(nodePrototype(id));',
  '    Object.defineProperty(target, "__auroraNodeId", { value: id });',
  '    const proxy = new Proxy(target, {',
  '      get(_target, key) {',
  '        if (key === "then") return undefined;',
  '        if (key === "__auroraNodeId") return id;',
  '        if (key === Symbol.toStringTag) { const type = Number(rpc({ op: "node.get", id, key: "nodeType" })); if (type === 1) { const namespace = rpc({ op: "node.get", id, key: "namespaceURI" }); if (namespace === "http://www.w3.org/1999/xhtml") return htmlInterfaceNameByTag.get(String(rpc({ op: "node.get", id, key: "localName" }))) || "HTMLElement"; return namespace === "http://www.w3.org/2000/svg" ? "SVGElement" : namespace === "http://www.w3.org/1998/Math/MathML" ? "MathMLElement" : "Element"; } return ({ 3: "Text", 8: "Comment", 9: "HTMLDocument", 10: "DocumentType", 11: "DocumentFragment" })[type] || "Node"; }',
  '        if (key === "style") return style(id);',
  '        if (key === "classList") return classList(id);',
  '        if (key === "dataset") return dataset(id);',
  '        if (key === "attributes") return namedNodeMap(proxy);',
  '        if (typeof key === "string" && nodeCharacterDataMethods.has(key) && ![3, 8].includes(Number(rpc({ op: "node.get", id, key: "nodeType" })))) return undefined;',
  '        if (typeof key === "string" && ["setPointerCapture", "releasePointerCapture", "hasPointerCapture"].includes(key) && Number(rpc({ op: "node.get", id, key: "nodeType" })) !== 1) return undefined;',
  '        if (key === "splitText" && Number(rpc({ op: "node.get", id, key: "nodeType" })) !== 3) return undefined;',
  '        if (typeof key === "string" && nodeMethods.has(key) && !(key === "remove" && Reflect.has(_target, key))) return nodeCall(id, key);',
  '        if (key === "addEventListener") return (type, callback, options) => addListener(id, type, callback, options);',
  '        if (key === "removeEventListener") return (type, callback, options) => removeListener(id, type, callback, options);',
  '        if (key === "dispatchEvent") return event => dispatchLocalEvent(proxy, event, false);',
  '        if (key === "toString") return () => "[object AuroraNode]";',
  '        if (Reflect.has(_target, key)) return Reflect.get(_target, key, proxy);',
  '        return rpc({ op: "node.get", id, key: String(key) });',
  '      },',
  '      set(_target, key, value) {',
  '        if (typeof key !== "string") return true;',
  '        if (key.startsWith("on") && key.length > 2) { setPropertyListener(id, key.slice(2), value); return true; }',
  '        if (key === "src" && String(rpc({ op: "node.get", id, key: "localName" })) === "img" && setBlobImageSource(id, value, "property")) return true;',
  '        let prototype = Object.getPrototypeOf(_target); while (prototype) { const descriptor = Object.getOwnPropertyDescriptor(prototype, key); if (descriptor) { if (typeof descriptor.set === "function") return Reflect.set(_target, key, value, proxy); break; } prototype = Object.getPrototypeOf(prototype); }',
  '        rpc({ op: "node.set", id, key, value: encode(value) });',
  '        if (key === "innerHTML") scanBlobImageSources(node(id));',
  '        if (key === "innerHTML" || key === "textContent") loadBlobCssImages(value);',
  '        return true;',
  '      },',
  '      has(_target, key) { return Reflect.has(_target, key) || typeof key === "string" && (nodeFacadeMethods.has(key) || !!rpc({ op: "node.has", id, key })); },',
  '    });',
  '    nodeCache.set(id, proxy);',
  '    return proxy;',
  '  }',
  '  function nodeCall(id, method) { return (...args) => { if (method === "setAttribute" && String(args[0]).toLowerCase() === "src" && String(rpc({ op: "node.get", id, key: "localName" })) === "img" && setBlobImageSource(id, args[1], "attribute")) return undefined; if (method === "setAttributeNS" && (args[0] == null || args[0] === "") && String(args[1]).toLowerCase() === "src" && String(rpc({ op: "node.get", id, key: "localName" })) === "img" && setBlobImageSource(id, args[2], "attribute")) return undefined; const result = rpc({ op: "node.call", id, method, args: args.map(encode) }); if (method === "insertAdjacentHTML") { scanBlobImageSources(node(id)); loadBlobCssImages(args[1]); } return method === "submit" || method === "requestSubmit" ? undefined : result; }; }',
  '  function scanBlobImageSources(root) { try { const images = String(root.localName ?? "").toLowerCase() === "img" ? [root] : root.querySelectorAll("img"); for (const image of images) { const src = image.getAttribute("src"); if (src) setBlobImageSource(image.__auroraNodeId, src, "markup"); } } catch {} }',
  '  const pixelAlphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";',
  '  function encodePixelData(data) { let encoded = ""; for (let index = 0; index < data.length; index += 3) { const first = data[index] & 255, hasSecond = index + 1 < data.length, hasThird = index + 2 < data.length, second = hasSecond ? data[index + 1] & 255 : 0, third = hasThird ? data[index + 2] & 255 : 0; encoded += pixelAlphabet[first >> 2] + pixelAlphabet[((first & 3) << 4) | (second >> 4)] + (hasSecond ? pixelAlphabet[((second & 15) << 2) | (third >> 6)] : "=") + (hasThird ? pixelAlphabet[third & 63] : "="); } return encoded; }',
  '  function decodePixelData(encoded, expectedLength) { if (typeof encoded !== "string" || !Number.isSafeInteger(expectedLength) || expectedLength < 0 || expectedLength > 32768 || encoded.length !== Math.ceil(expectedLength / 3) * 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) throw new Error("Android Canvas returned invalid pixel data"); const output = new Uint8ClampedArray(expectedLength); let offset = 0; for (let index = 0; index < encoded.length; index += 4) { const a = pixelAlphabet.indexOf(encoded[index]), b = pixelAlphabet.indexOf(encoded[index + 1]), c = encoded[index + 2] === "=" ? 0 : pixelAlphabet.indexOf(encoded[index + 2]), d = encoded[index + 3] === "=" ? 0 : pixelAlphabet.indexOf(encoded[index + 3]); if (a < 0 || b < 0 || c < 0 || d < 0) throw new Error("Android Canvas returned invalid base64 pixels"); if (offset < expectedLength) output[offset++] = (a << 2) | (b >> 4); if (offset < expectedLength) output[offset++] = ((b & 15) << 4) | (c >> 2); if (offset < expectedLength) output[offset++] = ((c & 3) << 6) | d; } return output; }',
  '  class ImageData { constructor(source, width, height, settings = {}) { let data; if (typeof source === "number") { height = width; width = source; if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || width > 4096 || height > 4096 || width * height * 4 > 524288) throw new RangeError("Android ImageData is limited to 512 KiB"); data = new Uint8ClampedArray(width * height * 4); } else { data = source; } if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || width > 4096 || height > 4096 || width * height * 4 > 524288) throw new RangeError("Android ImageData is limited to 512 KiB"); if (!data || data.length !== width * height * 4) throw new RangeError("ImageData bytes do not match its dimensions"); this.width = width; this.height = height; this.data = new Uint8ClampedArray(data); this.colorSpace = String(settings?.colorSpace || "srgb"); if (this.colorSpace !== "srgb") throw new TypeError("Android ImageData supports sRGB only"); Object.defineProperty(this, Symbol.toStringTag, { value: "ImageData" }); } }',
  '  globalThis.ImageData = ImageData;',
  '  const fontFaces = new Set();',
  '  function fontFamilyFromShorthand(value) { const source = String(value); const match = source.match(/(?:^|\\s)(?:\\d+(?:\\.\\d+)?(?:px|pt|pc|em|rem|%))(?:\\s*\\/\\s*[^\\s]+)?\\s+(.+)$/i); return (match?.[1] ?? source).split(",")[0].trim().replace(/^([\'"])(.*)\\1$/, "$2").toLowerCase(); }',
  '  class FontFace { constructor(family, source, descriptors = {}) { this.family = String(family).trim().replace(/^([\'"])(.*)\\1$/, "$2"); this.source = String(source); this.weight = String(descriptors.weight ?? "normal"); this.style = String(descriptors.style ?? "normal"); this.stretch = String(descriptors.stretch ?? "normal"); this.status = "unloaded"; this._loadPromise = null; Object.defineProperty(this, "__auroraFontFaceId", { value: rpc({ op: "font.create", family: this.family, source: this.source, descriptors: encode(descriptors) }) }); if (!this.family || this.family.length > 128 || this.source.length > 8192) throw new TypeError("Invalid Android FontFace family or source"); } get loaded() { return this.load(); } load() { if (this.status === "loaded") return Promise.resolve(this); if (this._loadPromise) return this._loadPromise; this.status = "loading"; this._loadPromise = new Promise((resolve, reject) => { let requestId; try { requestId = rpc({ op: "font.load.start", id: this.__auroraFontFaceId }); } catch (error) { reject(error); return; } const poll = () => { try { const status = rpc({ op: "font.load.poll", id: this.__auroraFontFaceId, requestId }); if (status === null) { setTimeout(poll, 25); return; } this.status = String(status); if (this.status !== "loaded") throw new Error("Android FontFace did not load"); resolve(this); } catch (error) { reject(error); } }; setTimeout(poll, 25); }).catch(error => { this.status = "error"; this._loadPromise = null; throw error; }); return this._loadPromise; } }',
  '  Object.defineProperty(FontFace.prototype, Symbol.toStringTag, { value: "FontFace" });',
  '  class FontFaceSet {',
  '    constructor() { this._faces = new Set(); this._listeners = new Map(); this._loadingFaces = new Set(); this._loadedFaces = []; this._failedFaces = []; this._readyPromise = Promise.resolve(this); this._resolveReady = null; this.onloading = null; this.onloadingdone = null; this.onloadingerror = null; }',
  '    get size() { return rpc({ op: "font.size" }); } get status() { return this._loadingFaces.size ? "loading" : "loaded"; } get ready() { return this._readyPromise; }',
  '    add(face) { if (!(face instanceof FontFace)) throw new TypeError("FontFaceSet.add expects a FontFace"); if (!this._faces.has(face)) { rpc({ op: "font.add", id: face.__auroraFontFaceId }); this._faces.add(face); } return this; }',
  '    delete(face) { if (!this._faces.delete(face)) return false; rpc({ op: "font.delete", id: face.__auroraFontFaceId }); return true; } clear() { for (const face of [...this._faces]) this.delete(face); } has(face) { return this._faces.has(face); }',
  '    forEach(callback, thisArg) { for (const face of this._faces) callback.call(thisArg, face, face, this); } [Symbol.iterator]() { return this._faces[Symbol.iterator](); }',
  '    check(font) { const family = fontFamilyFromShorthand(font); return !!rpc({ op: "font.check", font: String(font) }) && ![...this._faces].some(face => face.family.toLowerCase() === family && face.status !== "loaded"); }',
  '    load(font) { const family = fontFamilyFromShorthand(font); return Promise.resolve().then(() => Promise.all([...this._faces].filter(face => face.family.toLowerCase() === family).map(face => face.load()))); }',
  '    _begin(face) { if (!this._faces.has(face) || this._loadingFaces.has(face)) return; const wasIdle = this._loadingFaces.size === 0; this._loadingFaces.add(face); if (!wasIdle) return; this._loadedFaces = []; this._failedFaces = []; this._readyPromise = new Promise(resolve => { this._resolveReady = resolve; }); this._emit("loading", []); }',
  '    _finish(face, failed) { if (!this._loadingFaces.delete(face)) return; (failed ? this._failedFaces : this._loadedFaces).push(face); if (this._loadingFaces.size) return; const loaded = this._loadedFaces.slice(), failedFaces = this._failedFaces.slice(); this._emit("loadingdone", loaded); if (failedFaces.length) this._emit("loadingerror", failedFaces); const resolve = this._resolveReady; this._resolveReady = null; if (resolve) resolve(this); }',
  '    _emit(type, fontfaces) { const event = new FontFaceSetLoadEvent(type, { fontfaces }); this.dispatchEvent(event); }',
  '    dispatchEvent(event) { if (!(event instanceof Event)) throw new TypeError("FontFaceSet.dispatchEvent expects an Event"); if (event.__auroraDispatching) throw new Error("Event is already being dispatched"); event.__auroraDispatching = true; event.target = this; event.currentTarget = this; event.eventPhase = 2; const invoke = listener => { try { if (typeof listener === "function") listener.call(this, event); else listener.handleEvent.call(listener, event); } catch (_) {} }; try { const handler = this["on" + event.type]; if (typeof handler === "function") invoke(handler); for (const record of [...(this._listeners.get(event.type) || [])]) { if (record.once) this.removeEventListener(event.type, record.listener, record.capture); invoke(record.listener); } } finally { event.currentTarget = null; event.eventPhase = 0; event.__auroraDispatching = false; } return !event.defaultPrevented; }',
  '    addEventListener(type, listener, options = false) { if (typeof listener !== "function" && !(listener && typeof listener.handleEvent === "function")) return; const key = String(type), capture = typeof options === "boolean" ? options : !!options?.capture, once = typeof options === "object" && !!options?.once, records = this._listeners.get(key) || []; if (records.some(record => record.listener === listener && record.capture === capture)) return; records.push({ listener, capture, once }); this._listeners.set(key, records); }',
  '    removeEventListener(type, listener, options = false) { const key = String(type), capture = typeof options === "boolean" ? options : !!options?.capture, records = (this._listeners.get(key) || []).filter(record => record.listener !== listener || record.capture !== capture); if (records.length) this._listeners.set(key, records); else this._listeners.delete(key); }',
  '  }',
  '  Object.defineProperty(FontFaceSet.prototype, Symbol.toStringTag, { value: "FontFaceSet" });',
  '  const documentFonts = new FontFaceSet();',
  '  const nativeFontFaceLoad = FontFace.prototype.load;',
  '  FontFace.prototype.load = function() { const tracked = documentFonts.has(this), pending = nativeFontFaceLoad.call(this); if (!tracked || this.status !== "loading") return pending; documentFonts._begin(this); return pending.then(face => { documentFonts._finish(this, false); return face; }, error => { documentFonts._finish(this, true); throw error; }); };',
  '  Object.assign(globalThis, { FontFace, FontFaceSet });',
  '  function putCanvasImageData(id, imageData, args) { if (!(imageData instanceof ImageData)) throw new TypeError("putImageData expects ImageData"); if (args.length !== 2 && args.length !== 6) throw new TypeError("putImageData expects a destination and optional dirty rectangle"); const base64 = encodePixelData(imageData.data), transferId = rpc({ op: "canvas.pixel.begin", id, width: imageData.width, height: imageData.height, dataLength: base64.length, args: args.map(Number) }); for (let offset = 0; offset < base64.length; offset += 1500) rpc({ op: "canvas.pixel.chunk", transferId, offset, chunk: base64.slice(offset, offset + 1500) }); rpc({ op: "canvas.pixel.commit", transferId }); }',
  '  const canvasMethods = new Set(["save", "restore", "reset", "getContextAttributes", "beginPath", "closePath", "moveTo", "lineTo", "rect", "roundRect", "arc", "ellipse", "arcTo", "quadraticCurveTo", "bezierCurveTo", "clip", "fill", "stroke", "isPointInPath", "isPointInStroke", "fillRect", "clearRect", "strokeRect", "fillText", "strokeText", "translate", "scale", "rotate", "transform", "setTransform", "resetTransform", "getTransform", "setLineDash", "getLineDash", "createLinearGradient", "createRadialGradient", "createConicGradient", "createPattern", "createImageData", "drawImage", "getImageData", "putImageData", "measureText", "getImageSmoothingQuality"]);',
  '  const canvasProperties = new Set(["fillStyle", "strokeStyle", "font", "textAlign", "textBaseline", "letterSpacing", "fontStretch", "lineWidth", "lineCap", "lineJoin", "miterLimit", "lineDashOffset", "globalAlpha", "globalCompositeOperation", "imageSmoothingEnabled", "imageSmoothingQuality", "filter", "shadowBlur", "shadowColor", "shadowOffsetX", "shadowOffsetY"]);',
  '  function canvasContext(id) { if (canvasContexts.has(id)) return canvasContexts.get(id); const isOffscreen = offscreenCanvasOwners.has(id), ContextClass = isOffscreen ? OffscreenCanvasRenderingContext2D : CanvasRenderingContext2D; const context = new Proxy(Object.create(ContextClass.prototype), { get(_target, key) { if (key === "canvas") return offscreenCanvasOwners.get(id) ?? node(id); if (key === "__auroraCanvasContextId") return id; if (key === Symbol.toStringTag) return isOffscreen ? "OffscreenCanvasRenderingContext2D" : "CanvasRenderingContext2D"; if (key === "createImageData") return (source, height) => source instanceof ImageData ? new ImageData(source.data, source.width, source.height, { colorSpace: source.colorSpace }) : new ImageData(source, height); if (key === "putImageData") return (imageData, ...args) => putCanvasImageData(id, imageData, args); if (typeof key === "string" && canvasMethods.has(key)) return (...args) => rpc({ op: "canvas.call", id, method: key, args: args.map(encode) }); if (typeof key === "string" && canvasProperties.has(key)) return rpc({ op: "canvas.get", id, key }); return undefined; }, set(_target, key, value) { if (typeof key === "string" && canvasProperties.has(key)) rpc({ op: "canvas.set", id, key, value: encode(value) }); return true; } }); canvasContexts.set(id, context); return context; }',
  '  let offscreenCanvasCount = 0;',
  '  const offscreenCanvasState = new WeakMap();',
  '  class OffscreenCanvas { constructor(width, height) { width = Number(width); height = Number(height); if (!Number.isInteger(width) || !Number.isInteger(height) || width < 0 || height < 0 || width > 16384 || height > 16384 || width * height > 1250000) throw new RangeError("Android OffscreenCanvas dimensions exceed the supported bounds"); if (offscreenCanvasCount >= 8) throw new RangeError("Android pages are limited to 8 OffscreenCanvas objects"); const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height; const id = canvas.__auroraNodeId; Object.defineProperty(this, "__auroraOffscreenCanvasId", { value: id }); offscreenCanvasOwners.set(id, this); offscreenCanvasState.set(this, { canvas, id }); offscreenCanvasCount++; } get width() { return offscreenCanvasState.get(this).canvas.width; } set width(value) { const state = offscreenCanvasState.get(this), size = Number(value); if (!Number.isInteger(size) || size < 0 || size > 16384 || size * this.height > 1250000) throw new RangeError("Android OffscreenCanvas width exceeds the supported bounds"); state.canvas.width = size; } get height() { return offscreenCanvasState.get(this).canvas.height; } set height(value) { const state = offscreenCanvasState.get(this), size = Number(value); if (!Number.isInteger(size) || size < 0 || size > 16384 || size * this.width > 1250000) throw new RangeError("Android OffscreenCanvas height exceeds the supported bounds"); state.canvas.height = size; } getContext(contextType, options) { if (String(contextType).toLowerCase() !== "2d") return null; return offscreenCanvasState.get(this).canvas.getContext("2d", options); } } Object.defineProperty(OffscreenCanvas.prototype, Symbol.toStringTag, { value: "OffscreenCanvas" }); globalThis.OffscreenCanvas = OffscreenCanvas;',
  '  class OffscreenCanvasRenderingContext2D { constructor() { throw new TypeError("Illegal constructor"); } } Object.defineProperty(OffscreenCanvasRenderingContext2D.prototype, Symbol.toStringTag, { value: "OffscreenCanvasRenderingContext2D" }); globalThis.OffscreenCanvasRenderingContext2D = OffscreenCanvasRenderingContext2D;',
  '  function pngCrc32(bytes) { let crc = 0xffffffff; for (const byte of bytes) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); } return (crc ^ 0xffffffff) >>> 0; }',
  '  function pngChunk(type, data) { const chunk = new Uint8Array(12 + data.length), view = new DataView(chunk.buffer); view.setUint32(0, data.length, false); for (let index = 0; index < 4; index++) chunk[4 + index] = type.charCodeAt(index); chunk.set(data, 8); view.setUint32(8 + data.length, pngCrc32(chunk.subarray(4, 8 + data.length)), false); return chunk; }',
  '  function encodeCanvasPng(width, height, pixels) { const rowBytes = width * 4, scanlines = new Uint8Array((rowBytes + 1) * height); for (let row = 0; row < height; row++) scanlines.set(pixels.subarray(row * rowBytes, (row + 1) * rowBytes), row * (rowBytes + 1) + 1); const blockCount = Math.ceil(scanlines.length / 65535), deflate = new Uint8Array(2 + scanlines.length + blockCount * 5 + 4); deflate[0] = 0x78; deflate[1] = 0x01; let offset = 2; for (let start = 0; start < scanlines.length;) { const length = Math.min(65535, scanlines.length - start), final = start + length === scanlines.length; deflate[offset++] = final ? 1 : 0; deflate[offset++] = length & 255; deflate[offset++] = length >>> 8; deflate[offset++] = (~length) & 255; deflate[offset++] = (~length) >>> 8 & 255; deflate.set(scanlines.subarray(start, start + length), offset); offset += length; start += length; } let a = 1, b = 0; for (const byte of scanlines) { a = (a + byte) % 65521; b = (b + a) % 65521; } const adler = ((b << 16) | a) >>> 0; deflate[offset++] = adler >>> 24; deflate[offset++] = adler >>> 16 & 255; deflate[offset++] = adler >>> 8 & 255; deflate[offset++] = adler & 255; const header = new Uint8Array(13), headerView = new DataView(header.buffer); headerView.setUint32(0, width, false); headerView.setUint32(4, height, false); header[8] = 8; header[9] = 6; const pieces = [new Uint8Array([137,80,78,71,13,10,26,10]), pngChunk("IHDR", header), pngChunk("IDAT", deflate), pngChunk("IEND", new Uint8Array(0))], result = new Uint8Array(pieces.reduce((size, piece) => size + piece.length, 0)); let cursor = 0; for (const piece of pieces) { result.set(piece, cursor); cursor += piece.length; } return result; }',
  '  function canvasPngBytes(canvas) { const width = Number(canvas.width), height = Number(canvas.height); if (width < 1 || height < 1 || width * height > 8192) return null; const context = canvas.getContext("2d"); if (!context) return null; return encodeCanvasPng(width, height, context.getImageData(0, 0, width, height).data); }',
  '  Object.defineProperties(htmlInterfaceGlobals.HTMLCanvasElement.prototype, { toBlob: { configurable: true, writable: true, value: function(callback, type, quality) { if (typeof callback !== "function") throw new TypeError("HTMLCanvasElement.toBlob requires a callback"); let bytes; try { bytes = canvasPngBytes(this); } catch (error) { if (error && error.name === "SecurityError") throw error; setTimeout(() => callback(null), 0); return; } if (!bytes) { setTimeout(() => callback(null), 0); return; } let blob; try { blob = new Blob([bytes], { type: "image/png" }); } catch { setTimeout(() => callback(null), 0); return; } setTimeout(() => callback(blob), 0); } }, toDataURL: { configurable: true, writable: true, value: function(type, quality) { const width = Number(this.width), height = Number(this.height); if (width < 1 || height < 1) return "data:,"; if (width * height > 8192) throw new RangeError("Android Canvas PNG conversion is limited to 8,192 pixels"); const bytes = canvasPngBytes(this); return bytes ? "data:image/png;base64," + encodeBase64(bytes) : "data:,"; } } });',
  '  Object.defineProperty(OffscreenCanvas.prototype, "convertToBlob", { configurable: true, writable: true, value: async function(options = {}) { const state = offscreenCanvasState.get(this); if (!state) throw new TypeError("OffscreenCanvas.convertToBlob requires an OffscreenCanvas"); const width = this.width, height = this.height; if (width < 1 || height < 1) throw new DOMException("OffscreenCanvas dimensions must be nonzero", "IndexSizeError"); if (width * height > 8192) throw new DOMException("Android PNG conversion is limited to 8,192 pixels", "QuotaExceededError"); if (options == null) options = {}; if (typeof options !== "object") throw new TypeError("OffscreenCanvas options must be an object"); const context = this.getContext("2d"), pixels = context.getImageData(0, 0, width, height).data, png = encodeCanvasPng(width, height, pixels); return new Blob([png], { type: "image/png" }); } });',
  '  let imageBitmapCount = 0, imageBitmapPixelCount = 0; const imageBitmapState = new WeakMap();',
  '  const releaseImageBitmapCanvas = canvas => { const id = canvas.__auroraNodeId; canvasContexts.delete(id); nodeCache.delete(id); rpc({ op: "canvas.release", id }); };',
  '  class ImageBitmap { constructor(token, canvas) { if (token !== imageBitmapToken) throw new TypeError("Illegal constructor"); const pixels = canvas.width * canvas.height; if (imageBitmapCount >= 8 || imageBitmapPixelCount + pixels > 1250000) throw new RangeError("Android pages are limited to 8 active ImageBitmap objects and 1.25 million aggregate pixels"); imageBitmapCount++; imageBitmapPixelCount += pixels; Object.defineProperties(this, { width: { value: canvas.width, enumerable: true }, height: { value: canvas.height, enumerable: true } }); imageBitmapState.set(this, { canvas, closed: false, pixels }); } close() { const state = imageBitmapState.get(this); if (!state || state.closed) return; state.closed = true; imageBitmapCount = Math.max(0, imageBitmapCount - 1); imageBitmapPixelCount = Math.max(0, imageBitmapPixelCount - state.pixels); releaseImageBitmapCanvas(state.canvas); state.canvas = null; } get [Symbol.toStringTag]() { return "ImageBitmap"; } }',
  '  const imageBitmapToken = {}; Object.defineProperty(ImageBitmap.prototype, Symbol.toStringTag, { value: "ImageBitmap" }); globalThis.ImageBitmap = ImageBitmap;',
  '  function imageBitmapSourceSize(source) { if (imageBitmapState.has(source)) { const state = imageBitmapState.get(source); if (state.closed || !state.canvas) throw new DOMException("The ImageBitmap is closed", "InvalidStateError"); return [state.canvas.width, state.canvas.height]; } if (source instanceof OffscreenCanvas) return [source.width, source.height]; if (source instanceof HTMLImageElement) { if (!source.complete || source.naturalWidth < 1 || source.naturalHeight < 1) throw new DOMException("The image is not available", "InvalidStateError"); return [source.naturalWidth, source.naturalHeight]; } if (source instanceof HTMLCanvasElement) return [source.width, source.height]; if (source && typeof source.__auroraAndroidImageId === "string") return [Number(source.naturalWidth), Number(source.naturalHeight)]; throw new TypeError("createImageBitmap requires a Blob, image, canvas, OffscreenCanvas, or ImageBitmap"); }',
  '  function decodeImageBlob(blob) { const bytes = blobBytes.get(blob); if (!bytes || bytes.length < 1 || bytes.length > 524288) return Promise.reject(new DOMException("The Blob is empty or exceeds Android image decode bounds", "InvalidStateError")); return new Promise((resolve, reject) => { let id; let settled = false; const release = () => { if (id !== undefined) { try { rpc({ op: "image.decode.release", id }); } catch {} id = undefined; } }; try { id = rpc({ op: "image.decode.begin", length: bytes.length, contentType: blob.type }); for (let offset = 0; offset < bytes.length; offset += 8190) { const chunk = bytes.subarray(offset, Math.min(bytes.length, offset + 8190)); rpc({ op: "image.decode.chunk", id, offset, length: chunk.length, data: encodeBase64(chunk) }); } rpc({ op: "image.decode.finish", id }); let attempts = 0; const poll = () => { if (settled) return; try { const result = rpc({ op: "image.decode.poll", id }); if (result === null) { if (++attempts > 1200) throw new Error("Android Blob image decode timed out"); setTimeout(poll, 16); return; } settled = true; release(); if (!result || typeof result.id !== "string" || !Number.isFinite(result.width) || !Number.isFinite(result.height)) throw new DOMException("Android could not decode the Blob image", "InvalidStateError"); resolve({ __auroraAndroidImageId: result.id, naturalWidth: Number(result.width), naturalHeight: Number(result.height), width: Number(result.width), height: Number(result.height) }); } catch (error) { settled = true; release(); reject(error); } }; setTimeout(poll, 0); } catch (error) { settled = true; release(); reject(error); } }); }',
  '  let activeImageBlobDecodes = 0; const queuedImageBlobDecodes = [];',
  '  function decodeImageBlobQueued(blob) { return new Promise((resolve, reject) => { const start = () => { activeImageBlobDecodes++; decodeImageBlob(blob).then(resolve, reject).finally(() => { activeImageBlobDecodes--; const next = queuedImageBlobDecodes.shift(); if (next) next(); }); }; if (activeImageBlobDecodes < 2) start(); else if (queuedImageBlobDecodes.length >= 4) reject(new DOMException("Android Blob image decode queue is full", "QuotaExceededError")); else queuedImageBlobDecodes.push(start); }); }',
  '  function decodeBlobObjectUrl(url, blob) { if (blobImageDecodes.has(url)) return blobImageDecodes.get(url); const pending = decodeImageBlobQueued(blob).catch(error => { if (blobImageDecodes.get(url) === pending) blobImageDecodes.delete(url); throw error; }); blobImageDecodes.set(url, pending); return pending; }',
  '  function loadBlobCssImages(input) { const text = String(input); let cursor = 0; while ((cursor = text.toLowerCase().indexOf("url(", cursor)) >= 0) { const end = text.indexOf(")", cursor + 4); if (end < 0) break; let source = text.slice(cursor + 4, end).trim(); cursor = end + 1; const quote = source.charCodeAt(0); if (source.length >= 2 && (quote === 34 && source.charCodeAt(source.length - 1) === 34 || quote === 39 && source.charCodeAt(source.length - 1) === 39)) source = source.slice(1, -1); let url; try { url = new URL(source, location.href).href; } catch { continue; } const blob = objectUrlRegistry.get(url); if (!blob) continue; decodeBlobObjectUrl(url, blob).then(image => { try { rpc({ op: "image.blob.cache", url, imageId: image.__auroraAndroidImageId, width: image.naturalWidth, height: image.naturalHeight }); } catch {} }, () => {}); } }',
  '  function imageErrorCategory(error) { const name = typeof error?.name === "string" ? error.name : "Error", message = typeof error?.message === "string" ? error.message : ""; if (name === "Error") { if (message === "Android could not decode the raster image") return "Error:native-raster-rejected"; if (message === "Android could not decode the Blob image") return "Error:native-blob-rejected"; if (message === "Android Blob image decode timed out") return "Error:native-decode-timeout"; if (message === "Android Blob image decode identifier is unknown or expired") return "Error:expired-decode-id"; if (message === "Android page fetch queue is full" || message === "Android global page fetch limit reached") return "Error:native-request-capacity"; } return ["AbortError", "EncodingError", "InvalidStateError", "NetworkError", "NotSupportedError", "QuotaExceededError", "RangeError", "SecurityError", "TypeError"].includes(name) ? name : "Error"; }',
  '  function setBlobImageSource(nodeId, input, source = "property") { let url; try { url = new URL(String(input), location.href).href; } catch { return false; } const blob = objectUrlRegistry.get(url); if (!blob) { console.warn("AURORA_BLOB_IMAGE_URL_MISSING", source); return false; } let generation; try { generation = rpc({ op: "image.blob.begin", nodeId, url }); } catch (error) { console.error("AURORA_BLOB_IMAGE_BEGIN_FAILED", imageErrorCategory(error)); return false; } decodeBlobObjectUrl(url, blob).then(image => { try { const accepted = rpc({ op: "image.blob.finish", nodeId, url, generation, imageId: image.__auroraAndroidImageId, width: image.naturalWidth, height: image.naturalHeight }); if (!accepted) console.error("AURORA_BLOB_IMAGE_FINISH_REJECTED"); } catch (error) { console.error("AURORA_BLOB_IMAGE_FINISH_FAILED", imageErrorCategory(error)); } }, error => { console.error("AURORA_BLOB_IMAGE_DECODE_FAILED", imageErrorCategory(error)); try { rpc({ op: "image.blob.finish", nodeId, url, generation, imageId: null, width: 0, height: 0 }); } catch (finishError) { console.error("AURORA_BLOB_IMAGE_FAILURE_FINISH_FAILED", imageErrorCategory(finishError)); } }); return true; }',
  '  function createImageBitmap(source, ...args) { return Promise.resolve().then(() => source instanceof Blob ? decodeImageBlobQueued(source) : source).then(sourceImage => { if (![0, 1, 4, 5].includes(args.length)) throw new TypeError("Unsupported createImageBitmap overload"); const [sourceWidth, sourceHeight] = imageBitmapSourceSize(sourceImage); if (sourceWidth < 1 || sourceHeight < 1 || sourceWidth * sourceHeight > 1250000) throw new DOMException("The image source exceeds Android bitmap bounds", "InvalidStateError"); let sx = 0, sy = 0, sw = sourceWidth, sh = sourceHeight, options = {}; if (args.length === 1) options = args[0]; else if (args.length === 4 || args.length === 5) { [sx, sy, sw, sh] = args.slice(0, 4).map(value => Math.trunc(Number(value))); if (![sx, sy, sw, sh].every(Number.isFinite) || sw === 0 || sh === 0) throw new RangeError("The createImageBitmap source rectangle is invalid"); if (sw < 0) { sx += sw; sw = -sw; } if (sh < 0) { sy += sh; sh = -sh; } if (args.length === 5) options = args[4]; } if (options == null) options = {}; if (typeof options !== "object") throw new TypeError("createImageBitmap options must be an object"); const orientation = String(options.imageOrientation ?? "from-image"), premultiply = String(options.premultiplyAlpha ?? "default"), colorSpace = String(options.colorSpaceConversion ?? "default"), quality = String(options.resizeQuality ?? "low"); if (!["from-image", "flipY"].includes(orientation) || !["default", "premultiply"].includes(premultiply) || colorSpace !== "default" || !["low", "medium", "high"].includes(quality)) throw new DOMException("Requested createImageBitmap options are unsupported", "NotSupportedError"); let width = sw, height = sh; const resizeWidth = options.resizeWidth === undefined ? undefined : Math.trunc(Number(options.resizeWidth)), resizeHeight = options.resizeHeight === undefined ? undefined : Math.trunc(Number(options.resizeHeight)); if (resizeWidth !== undefined || resizeHeight !== undefined) { if (resizeWidth !== undefined && (!Number.isFinite(resizeWidth) || resizeWidth < 1 || resizeWidth > 16384) || resizeHeight !== undefined && (!Number.isFinite(resizeHeight) || resizeHeight < 1 || resizeHeight > 16384)) throw new RangeError("The requested ImageBitmap size is invalid"); width = resizeWidth ?? Math.max(1, Math.round(sw * resizeHeight / sh)); height = resizeHeight ?? Math.max(1, Math.round(sh * resizeWidth / sw)); } if (width > 16384 || height > 16384 || width * height > 1250000) throw new RangeError("Android ImageBitmap dimensions exceed the supported bounds"); const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height; try { const context = canvas.getContext("2d"); context.imageSmoothingEnabled = true; context.imageSmoothingQuality = quality; if (orientation === "flipY") { context.translate(0, height); context.scale(1, -1); } if (sx === 0 && sy === 0 && sw === sourceWidth && sh === sourceHeight) context.drawImage(sourceImage, 0, 0, width, height); else context.drawImage(sourceImage, sx, sy, sw, sh, 0, 0, width, height); return new ImageBitmap(imageBitmapToken, canvas); } catch (error) { releaseImageBitmapCanvas(canvas); throw error; } }); } globalThis.createImageBitmap = createImageBitmap;',
  '  Object.defineProperty(OffscreenCanvas.prototype, "transferToImageBitmap", { configurable: true, writable: true, value: function() { const state = offscreenCanvasState.get(this), width = this.width, height = this.height; const snapshot = document.createElement("canvas"); snapshot.width = width; snapshot.height = height; try { snapshot.getContext("2d").drawImage(state.canvas, 0, 0); const bitmap = new ImageBitmap(imageBitmapToken, snapshot); state.canvas.width = width; return bitmap; } catch (error) { releaseImageBitmapCanvas(snapshot); throw error; } } });',
  '  function canvasGradient(id) { if (canvasGradients.has(id)) return canvasGradients.get(id); const gradient = Object.create(CanvasGradient.prototype); Object.defineProperty(gradient, "__auroraGradientId", { value: id }); gradient.addColorStop = (offset, color) => { rpc({ op: "canvas.gradientStop", id, offset: Number(offset), color: String(color) }); }; canvasGradients.set(id, gradient); return gradient; }',
  '  function canvasPattern(id) { if (canvasPatterns.has(id)) return canvasPatterns.get(id); const pattern = Object.create(CanvasPattern.prototype); Object.defineProperty(pattern, "__auroraPatternId", { value: id }); pattern.setTransform = transform => { const source = transform == null ? { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 } : transform; const keys = ["a", "b", "c", "d", "e", "f"], aliases = ["m11", "m12", "m21", "m22", "m41", "m42"]; const matrix = Object.fromEntries(keys.map((key, index) => [key, Number(source[key] ?? source[aliases[index]] ?? [1, 0, 0, 1, 0, 0][index])])); rpc({ op: "canvas.patternTransform", id, transform: encode(matrix) }); }; canvasPatterns.set(id, pattern); return pattern; }',
  '  class Path2D { constructor(source) { let sourceId = null, data = null; if (source instanceof Path2D) sourceId = source.__auroraPath2DId; else if (source !== undefined) data = String(source); const id = rpc({ op: "canvas.path.create", sourceId, data }); Object.defineProperty(this, "__auroraPath2DId", { value: id }); } addPath(path, transform) { if (!(path instanceof Path2D)) throw new TypeError("Path2D.addPath requires a Path2D"); const source = transform ?? {}, keys = ["a", "b", "c", "d", "e", "f"], aliases = ["m11", "m12", "m21", "m22", "m41", "m42"], defaults = [1, 0, 0, 1, 0, 0]; const matrix = Object.fromEntries(keys.map((key, index) => [key, Number(source[key] ?? source[aliases[index]] ?? defaults[index])])); rpc({ op: "canvas.path.call", id: this.__auroraPath2DId, method: "addPath", args: [encode(path), matrix] }); } closePath() { rpc({ op: "canvas.path.call", id: this.__auroraPath2DId, method: "closePath", args: [] }); } moveTo(...args) { rpc({ op: "canvas.path.call", id: this.__auroraPath2DId, method: "moveTo", args }); } lineTo(...args) { rpc({ op: "canvas.path.call", id: this.__auroraPath2DId, method: "lineTo", args }); } rect(...args) { rpc({ op: "canvas.path.call", id: this.__auroraPath2DId, method: "rect", args }); } roundRect(...args) { rpc({ op: "canvas.path.call", id: this.__auroraPath2DId, method: "roundRect", args }); } arc(...args) { rpc({ op: "canvas.path.call", id: this.__auroraPath2DId, method: "arc", args }); } ellipse(...args) { rpc({ op: "canvas.path.call", id: this.__auroraPath2DId, method: "ellipse", args }); } arcTo(...args) { rpc({ op: "canvas.path.call", id: this.__auroraPath2DId, method: "arcTo", args }); } quadraticCurveTo(...args) { rpc({ op: "canvas.path.call", id: this.__auroraPath2DId, method: "quadraticCurveTo", args }); } bezierCurveTo(...args) { rpc({ op: "canvas.path.call", id: this.__auroraPath2DId, method: "bezierCurveTo", args }); } } Object.defineProperty(Path2D.prototype, Symbol.toStringTag, { value: "Path2D" }); globalThis.Path2D = Path2D;',
  '  function addListener(id, type, callback, options) {',
  '    if (typeof callback !== "function" && !(callback && typeof callback.handleEvent === "function")) return;',
  '    const capture = typeof options === "boolean" ? options : !!(options && options.capture);',
  '    const once = !!(options && typeof options === "object" && options.once);',
  '    if ([...listeners.values()].some(record => record.targetKind === "node" && record.targetId === id && record.type === String(type) && record.callback === callback && record.capture === capture)) return;',
  '    if (listeners.size >= 1024) throw new Error("Android page event listener limit reached");',
  '    const listenerId = nextListener++;',
  '    const record = { id: listenerId, type: String(type), callback, capture, once, targetId: id, targetKind: "node" };',
  '    listeners.set(listenerId, record);',
  '    rpc({ op: "event.add", target: "node", id, listenerId, type: record.type, capture, once });',
  '  }',
  '  function removeListener(id, type, callback, options) {',
  '    const capture = typeof options === "boolean" ? options : !!(options && options.capture);',
  '    for (const [listenerId, record] of listeners) {',
  '      if (record.targetKind === "node" && record.targetId === id && record.type === String(type) && record.callback === callback && record.capture === capture) {',
  '        listeners.delete(listenerId); rpc({ op: "event.remove", target: "node", id, listenerId }); break;',
  '      }',
  '    }',
  '  }',
  '  function setPropertyListener(id, type, callback) {',
  '    const key = id + ":" + type;',
  '    const prior = propertyListeners.get(key);',
  '    if (prior) removeListener(id, type, prior, false);',
  '    if (typeof callback === "function" || callback && typeof callback.handleEvent === "function") {',
  '      propertyListeners.set(key, callback); addListener(id, type, callback, false);',
  '    } else propertyListeners.delete(key);',
  '  }',
  '  function style(id) {',
  '    return new Proxy(Object.create(null), {',
  '      get(_target, key) {',
  '        if (key === "setProperty") return (name, value, priority) => { const text = String(value); const result = rpc({ op: "style.call", id, method: "setProperty", args: [String(name), text, String(priority || "")] }); loadBlobCssImages(text); return result; };',
  '        if (key === "getPropertyValue") return name => rpc({ op: "style.call", id, method: "getPropertyValue", args: [String(name)] });',
  '        if (key === "getPropertyPriority") return name => rpc({ op: "style.call", id, method: "getPropertyPriority", args: [String(name)] });',
  '        if (key === "removeProperty") return name => rpc({ op: "style.call", id, method: "removeProperty", args: [String(name)] });',
  '        if (key === "item") return index => rpc({ op: "style.call", id, method: "item", args: [Number(index)] });',
  '        if (key === "length") return rpc({ op: "style.get", id, key: "length" });',
  '        if (key === "cssText") return rpc({ op: "style.get", id, key: "cssText" });',
  '        if (key === "toString") return () => rpc({ op: "style.get", id, key: "cssText" });',
  '        return rpc({ op: "style.call", id, method: "getPropertyValue", args: [camelToCss(String(key))] });',
  '      },',
  '      set(_target, key, value) {',
  '        const name = key === "cssText" ? "cssText" : camelToCss(String(key));',
  '        if (name === "cssText") { rpc({ op: "style.set", id, key: name, value: String(value) }); loadBlobCssImages(String(value)); }',
  '        else { rpc({ op: "style.call", id, method: "setProperty", args: [name, String(value), ""] }); loadBlobCssImages(String(value)); }',
  '        return true;',
  '      }',
  '    });',
  '  }',
  '  const camelToCss = value => value.replace(/[A-Z]/g, char => "-" + char.toLowerCase());',
  '__AURORA_SHARED_DOM_TOKEN_LIST_FACADE__',
  '  function dataset(id) {',
  '    const toAttr = key => "data-" + String(key).replace(/[A-Z]/g, char => "-" + char.toLowerCase());',
  '    return new Proxy(Object.create(null), {',
  '      get(_target, key) { if (typeof key !== "string") return undefined; return rpc({ op: "node.call", id, method: "getAttribute", args: [toAttr(key)] }) ?? undefined; },',
  '      set(_target, key, value) { if (typeof key !== "string") return true; rpc({ op: "node.call", id, method: "setAttribute", args: [toAttr(key), String(value)] }); return true; },',
  '      deleteProperty(_target, key) { if (typeof key === "string") rpc({ op: "node.call", id, method: "removeAttribute", args: [toAttr(key)] }); return true; },',
  '      ownKeys() { return rpc({ op: "node.call", id, method: "getAttributeNames", args: [] }).filter(key => key.startsWith("data-")).map(key => key.slice(5).replace(/-([a-z])/g, (_m, c) => c.toUpperCase())); },',
  '      getOwnPropertyDescriptor(_target, key) { return typeof key === "string" ? { enumerable: true, configurable: true } : undefined; }',
  '    });',
  '  }',
  '  const documentMethodNames = new Set(["createElement", "createElementNS", "createTextNode", "createComment", "createDocumentFragment", "createRange", "createTreeWalker", "createNodeIterator", "createEvent", "getSelection", "getElementById", "querySelector", "querySelectorAll", "getElementsByTagName", "getElementsByClassName", "getElementsByName", "elementFromPoint", "elementsFromPoint", "write", "writeln", "addEventListener", "removeEventListener", "dispatchEvent"]);',
  '  const documentNodeMethodNames = new Set(["appendChild", "insertBefore", "removeChild", "replaceChild", "remove", "contains", "hasChildNodes", "getRootNode", "isSameNode", "isEqualNode", "compareDocumentPosition", "lookupPrefix", "lookupNamespaceURI", "isDefaultNamespace", "normalize", "cloneNode", "append", "prepend", "replaceChildren"]);',
  '  const documentPropertyNames = new Set(["fonts", "documentElement", "head", "body", "activeElement", "currentScript", "parentNode", "parentElement", "ownerDocument", "childNodes", "children", "firstChild", "lastChild", "firstElementChild", "lastElementChild", "doctype", "childElementCount", "isConnected", "title", "URL", "documentURI", "readyState", "compatMode", "forms", "images", "scripts", "links", "anchors", "styleSheets", "visibilityState", "hidden", "characterSet", "charset", "referrer", "nodeType", "nodeName", "nodeValue", "textContent", "defaultView", "__auroraNodeId"]);',
  '  const document = new Proxy(Object.create(HTMLDocument.prototype), {',
  '    get(_target, key) {',
  '      if (key === "fonts") return documentFonts;',
  '      if (key === Symbol.toStringTag) return "HTMLDocument";',
  '      if (key === "createElement") return tag => rpc({ op: "document.call", method: "createElement", args: [String(tag)] });',
  '      if (key === "createElementNS") return (ns, name) => rpc({ op: "document.call", method: "createElementNS", args: [ns == null ? null : String(ns), String(name)] });',
  '      if (key === "createTextNode") return text => rpc({ op: "document.call", method: "createTextNode", args: [String(text)] });',
  '      if (key === "createComment") return text => rpc({ op: "document.call", method: "createComment", args: [String(text)] });',
  '      if (key === "write" || key === "writeln") return (...parts) => rpc({ op: "document.call", method: String(key), args: parts.map(String) });',
  '      if (key === "createDocumentFragment") return () => rpc({ op: "document.call", method: "createDocumentFragment", args: [] });',
  '      if (key === "createRange") return () => new globalThis.Range();',
  '      if (key === "getSelection") return () => globalThis.getSelection();',
  '      if (key === "createEvent") return interfaceName => { const name = String(interfaceName).toLowerCase(); if (name.includes("mouse")) return new MouseEvent(""); if (name.includes("keyboard")) return new KeyboardEvent(""); if (name.includes("custom")) return new CustomEvent(""); if (name.includes("ui")) return new UIEvent(""); return new Event(""); };',
  '      if (key === "getElementById") return id => rpc({ op: "document.call", method: "getElementById", args: [String(id)] });',
  '      if (["querySelector", "querySelectorAll", "getElementsByTagName", "getElementsByClassName", "getElementsByName", "elementFromPoint", "elementsFromPoint"].includes(key)) return (...args) => rpc({ op: "document.call", method: String(key), args: args.map(encode) });',
  '      if (key === "addEventListener") return (type, callback, options) => addWindowOrDocumentListener(0, type, callback, options);',
  '      if (key === "removeEventListener") return (type, callback, options) => removeWindowOrDocumentListener(0, type, callback, options);',
  '      if (key === "dispatchEvent") return event => dispatchLocalEvent(document, event, false);',
  '      if (typeof key === "string" && key.startsWith("on")) return propertyListeners.get("0:" + key.slice(2)) ?? null;',
  '      if (key === "then") return undefined;',
  '      if (Reflect.has(_target, key)) return Reflect.get(_target, key);',
  '      if (key === "_selectionPaintState") return _target._selectionPaintState ?? null;',
  '      if (key === "__auroraNodeId") return documentNodeId();',
  '      if (typeof key === "string" && documentNodeMethodNames.has(key)) return nodeCall(documentNodeId(), key);',
  '      if (key === "nodeValue" || key === "textContent") return null;',
  '      return rpc({ op: "document.get", key: String(key) });',
  '    },',
  '    set(_target, key, value) { if (key === "_selectionPaintState") { _target._selectionPaintState = value; return true; } if (key === "nodeValue" || key === "textContent") return true; if (typeof key === "string" && key.startsWith("on")) { setPropertyListener(0, key.slice(2), value); return true; } rpc({ op: "document.set", key: String(key), value: encode(value) }); return true; },',
  '    has(_target, key) { return Reflect.has(_target, key) || typeof key === "string" && (documentMethodNames.has(key) || documentNodeMethodNames.has(key) || documentPropertyNames.has(key) || key.startsWith("on")); }',
  '  });',
  '  documentProxy = document;',
  '  globalThis.__auroraGetDocumentTextOffset = (target, offset) => rpc({ op: "selection.textOffset", target: encode(target), offset: Number(offset) });',
  '  globalThis.__auroraSetSelectionPaintRange = (start, end) => rpc({ op: "selection.paintRange", start, end });',
  '  globalThis.__auroraParseDOMMatrixString = value => JSON.stringify(rpc({ op: "matrix.parse", input: String(value) }));',
  '  function addWindowOrDocumentListener(target, type, callback, options) {',
  '    if (target === 0) return addListener(0, type, callback, options);',
  '  }',
  '  function removeWindowOrDocumentListener(target, type, callback, options) {',
  '    if (target === 0) return removeListener(0, type, callback, options);',
  '  }',
  '  const globalListeners = new Map();',
  '  function dispatchLocalEvent(target, event, isWindow) {',
  '    if (!(event instanceof Event)) throw new TypeError("dispatchEvent expects an Event");',
  '    if (event.__auroraDispatching) throw new DOMException("The event is already being dispatched", "InvalidStateError");',
  '    event.__auroraDispatching = true; event._stopped = false; event._immediateStopped = false; event.target = target; event.isTrusted = false;',
  '    const path = []; if (isWindow) path.push(globalThis); else { let current = target; while (current) { path.push(current); current = current.parentNode; } }',
  '    const idFor = current => current === documentProxy ? 0 : Number(current && current.__auroraNodeId);',
  '    const invoke = (current, phase, capture, targetIsWindow = false) => {',
  '      event.currentTarget = current; event.eventPhase = phase; event._immediateStopped = false;',
  '      const wantedId = idFor(current); const source = targetIsWindow ? globalListeners : listeners;',
  '      for (const [listenerId, record] of [...source]) {',
  '        if (record.type !== event.type || record.capture !== capture) continue;',
  '        if (targetIsWindow ? record.targetKind !== "window" : record.targetKind !== "node" || record.targetId !== wantedId) continue;',
  '        try { if (typeof record.callback === "function") record.callback.call(current, event); else record.callback.handleEvent(event); }',
  '        finally { if (record.once) { source.delete(listenerId); listeners.delete(listenerId); try { rpc({ op: "event.remove", target: targetIsWindow ? "window" : "node", id: wantedId, listenerId }); } catch {} } }',
  '        if (event._immediateStopped) break;',
  '      }',
  '    };',
  '    try {',
  '      if (isWindow) { invoke(globalThis, 2, true, true); if (!event._immediateStopped) invoke(globalThis, 2, false, true); }',
  '      else {',
  '        const ancestors = path.slice(1); invoke(globalThis, 1, true, true);',
  '        for (let index = ancestors.length - 1; index >= 0 && !event._stopped; index--) invoke(ancestors[index], 1, true);',
  '        if (!event._stopped) { invoke(target, 2, true); if (!event._immediateStopped) invoke(target, 2, false); }',
  '        if (event.bubbles && !event._stopped) { for (const current of ancestors) { invoke(current, 3, false); if (event._stopped) break; } if (!event._stopped) invoke(globalThis, 3, false, true); }',
  '      }',
  '      return !event.defaultPrevented;',
  '    } finally { event.currentTarget = null; event.eventPhase = 0; event.__auroraDispatching = false; }',
  '  }',
  '  globalThis.window = globalThis;',
  '  globalThis.self = globalThis;',
  '  globalThis.top = globalThis.parent = globalThis.frames = globalThis;',
  '  globalThis.document = document;',
  '  class CanvasRenderingContext2D { constructor() { throw new TypeError("Illegal constructor"); } } class CanvasGradient { constructor() { throw new TypeError("Illegal constructor"); } } class CanvasPattern { constructor() { throw new TypeError("Illegal constructor"); } } Object.defineProperty(CanvasGradient.prototype, Symbol.toStringTag, { value: "CanvasGradient" }); Object.defineProperty(CanvasPattern.prototype, Symbol.toStringTag, { value: "CanvasPattern" });',
  '  Object.assign(globalThis, { CanvasRenderingContext2D, CanvasGradient, CanvasPattern });',
  '  class HTMLImageElement { constructor(width, height) { const image = document.createElement("img"); if (width !== undefined) image.width = Number(width); if (height !== undefined) image.height = Number(height); return image; } static [Symbol.hasInstance](value) { return !!value && String(value.tagName || "").toLowerCase() === "img"; } }',
  '  globalThis.HTMLImageElement = HTMLImageElement; globalThis.Image = HTMLImageElement;',
  '  Object.defineProperty(htmlInterfaceGlobals.HTMLImageElement.prototype, "decode", { configurable: true, writable: true, value: function() { const image = this; return new Promise((resolve, reject) => { let settled = false; const cleanup = () => { image.removeEventListener("load", onLoad); image.removeEventListener("error", onError); }; const finish = error => { if (settled) return; settled = true; cleanup(); if (error) reject(error); else resolve(); }; const onLoad = () => image.naturalWidth > 0 && image.naturalHeight > 0 ? finish() : finish(new DOMException("The image could not be decoded", "EncodingError")); const onError = () => finish(new DOMException("The image could not be decoded", "EncodingError")); if (image.complete) { onLoad(); return; } image.addEventListener("load", onLoad, { once: true }); image.addEventListener("error", onError, { once: true }); if (image.complete) onLoad(); }); } });',
  '  class Event {',
  '    constructor(type, init = {}) { this.type = String(type); this.bubbles = !!init.bubbles; this.cancelable = !!init.cancelable; this.composed = !!init.composed; this.defaultPrevented = false; this.target = null; this.currentTarget = null; this.eventPhase = 0; this.isTrusted = false; this.timeStamp = performance.now(); this._stopped = false; this._immediateStopped = false; }',
  '    preventDefault() { if (this.cancelable) this.defaultPrevented = true; } stopPropagation() { this._stopped = true; } stopImmediatePropagation() { this._stopped = true; this._immediateStopped = true; }',
  '    initEvent(type, bubbles = false, cancelable = false) { if (this.__auroraDispatching) return; this.type = String(type); this.bubbles = !!bubbles; this.cancelable = !!cancelable; this.defaultPrevented = false; }',
  '    composedPath() { const path = []; let current = this.target; while (current) { path.push(current); current = current.parentNode; } return path; }',
  '  }',
  '  class ProgressEvent extends Event { constructor(type, init = {}) { super(type, init); this.lengthComputable = !!init.lengthComputable; this.loaded = Math.max(0, Number(init.loaded) || 0); this.total = Math.max(0, Number(init.total) || 0); } } Object.defineProperty(ProgressEvent.prototype, Symbol.toStringTag, { value: "ProgressEvent" });',
  '  class UIEvent extends Event { constructor(type, init = {}) { super(type, init); this.detail = Number(init.detail ?? 0); this.view = init.view ?? null; } initUIEvent(type, bubbles = false, cancelable = false, view = null, detail = 0) { this.initEvent(type, bubbles, cancelable); this.view = view; this.detail = Number(detail) || 0; } }',
  '  class CustomEvent extends Event { constructor(type, init = {}) { super(type, init); this.detail = init.detail == null ? null : init.detail; } initCustomEvent(type, bubbles = false, cancelable = false, detail = null) { this.initEvent(type, bubbles, cancelable); this.detail = detail == null ? null : detail; } }',
  '  class MouseEvent extends UIEvent { constructor(type, init = {}) { super(type, init); for (const key of ["clientX", "clientY", "pageX", "pageY", "screenX", "screenY", "button", "buttons", "movementX", "movementY"]) this[key] = Number(init[key] ?? 0); for (const key of ["altKey", "ctrlKey", "shiftKey", "metaKey"]) this[key] = !!init[key]; this.relatedTarget = init.relatedTarget ?? null; } initMouseEvent(type, bubbles, cancelable, view, detail, screenX, screenY, clientX, clientY, ctrlKey, altKey, shiftKey, metaKey, button, relatedTarget) { this.initEvent(type, bubbles, cancelable); Object.assign(this, { view: view ?? null, detail: Number(detail) || 0, screenX: Number(screenX) || 0, screenY: Number(screenY) || 0, clientX: Number(clientX) || 0, clientY: Number(clientY) || 0, ctrlKey: !!ctrlKey, altKey: !!altKey, shiftKey: !!shiftKey, metaKey: !!metaKey, button: Number(button) || 0, relatedTarget: relatedTarget ?? null }); } }',
  '  class PointerEvent extends MouseEvent { constructor(type, init = {}) { super(type, init); this.pointerId = Number(init.pointerId ?? 0); this.pointerType = String(init.pointerType ?? ""); this.isPrimary = !!init.isPrimary; this.width = Number(init.width ?? 1); this.height = Number(init.height ?? 1); this.pressure = Number(init.pressure ?? 0); this.tangentialPressure = Number(init.tangentialPressure ?? 0); this.tiltX = Number(init.tiltX ?? 0); this.tiltY = Number(init.tiltY ?? 0); this.twist = Number(init.twist ?? 0); } }',
  '  class Touch { constructor(init = {}) { if (!init || typeof init !== "object" || !init.target) throw new TypeError("Touch requires a target"); this.identifier = Number(init.identifier ?? 0); this.target = init.target; for (const key of ["screenX", "screenY", "clientX", "clientY", "pageX", "pageY", "radiusX", "radiusY", "rotationAngle", "force"]) this[key] = Number(init[key] ?? 0); } } Object.defineProperty(Touch.prototype, Symbol.toStringTag, { value: "Touch" });',
  '  class TouchList extends Array { item(index) { return this[Number(index)] ?? null; } } Object.defineProperty(TouchList.prototype, Symbol.toStringTag, { value: "TouchList" });',
  '  const makeTouchList = values => { const list = new TouchList(); for (const value of Array.isArray(values) ? values.slice(0, 10) : []) { if (value instanceof Touch) list.push(value); else { const touch = Object.create(Touch.prototype); Object.assign(touch, value); touch.target = decode(value.target); list.push(touch); } } return list; };',
  '  class TouchEvent extends UIEvent { constructor(type, init = {}) { super(type, init); this.touches = makeTouchList(init.touches); this.targetTouches = makeTouchList(init.targetTouches); this.changedTouches = makeTouchList(init.changedTouches); for (const key of ["altKey", "ctrlKey", "shiftKey", "metaKey"]) this[key] = !!init[key]; } } Object.defineProperty(TouchEvent.prototype, Symbol.toStringTag, { value: "TouchEvent" });',
  '  class KeyboardEvent extends UIEvent { constructor(type, init = {}) { super(type, init); this.key = String(init.key ?? ""); this.code = String(init.code ?? ""); this.location = Number(init.location ?? 0); this.repeat = !!init.repeat; for (const key of ["altKey", "ctrlKey", "shiftKey", "metaKey"]) this[key] = !!init[key]; this.keyCode = Number(init.keyCode ?? 0); this.which = Number(init.which ?? this.keyCode); } getModifierState(key) { const map = { Alt: this.altKey, Control: this.ctrlKey, Shift: this.shiftKey, Meta: this.metaKey }; return !!map[String(key)]; } }',
  '  class WheelEvent extends MouseEvent { constructor(type, init = {}) { super(type, init); this.deltaX = Number(init.deltaX ?? 0); this.deltaY = Number(init.deltaY ?? 0); this.deltaZ = Number(init.deltaZ ?? 0); this.deltaMode = Number(init.deltaMode ?? 0); } }',
  '  class InputEvent extends UIEvent { constructor(type, init = {}) { super(type, init); this.data = init.data ?? null; this.inputType = String(init.inputType ?? ""); this.isComposing = !!init.isComposing; } }',
  '  class FocusEvent extends UIEvent { constructor(type, init = {}) { super(type, init); this.relatedTarget = init.relatedTarget ?? null; } }',
  '  class SubmitEvent extends Event { constructor(type, init = {}) { super(type, init); this.submitter = init.submitter ?? null; } }',
  '  class FormDataEvent extends Event { constructor(type, init = {}) { super(type, init); this.formData = init.formData ?? null; } }',
  '  class FontFaceSetLoadEvent extends Event { constructor(type, init = {}) { super(type, init); this.fontfaces = Object.freeze(Array.from(init.fontfaces ?? [])); } } Object.defineProperty(FontFaceSetLoadEvent.prototype, Symbol.toStringTag, { value: "FontFaceSetLoadEvent" });',
  '  class ResizeEvent extends Event {}',
  '  class MediaQueryListEvent extends Event { constructor(type, init = {}) { super(type, init); this.media = String(init.media ?? ""); this.matches = !!init.matches; } }',
  '  Object.assign(globalThis, { EventTarget, Event, ProgressEvent, UIEvent, MouseEvent, PointerEvent, Touch, TouchList, TouchEvent, KeyboardEvent, WheelEvent, CustomEvent, InputEvent, FocusEvent, SubmitEvent, FormDataEvent, FontFaceSetLoadEvent, ResizeEvent, MediaQueryListEvent });',
  '  globalThis.addEventListener = (type, callback, options) => {',
  '    if (typeof callback !== "function" && !(callback && typeof callback.handleEvent === "function")) return;',
  '    const capture = typeof options === "boolean" ? options : !!(options && options.capture);',
  '    const once = !!(options && typeof options === "object" && options.once);',
  '    if ([...globalListeners.values()].some(record => record.type === String(type) && record.callback === callback && record.capture === capture)) return;',
  '    if (listeners.size >= 1024) throw new Error("Android page event listener limit reached");',
  '    const listenerId = nextListener++; const record = { id: listenerId, type: String(type), callback, capture, once, targetKind: "window", targetId: 0 };',
  '    listeners.set(listenerId, record); globalListeners.set(listenerId, record);',
  '    rpc({ op: "event.add", target: "window", listenerId, type: record.type, capture, once });',
  '  };',
  '  globalThis.removeEventListener = (type, callback, options) => {',
  '    const capture = typeof options === "boolean" ? options : !!(options && options.capture);',
  '    for (const [id, record] of globalListeners) if (record.type === String(type) && record.callback === callback && record.capture === capture) {',
  '      globalListeners.delete(id); listeners.delete(id); rpc({ op: "event.remove", target: "window", listenerId: id }); break;',
  '    }',
  '  };',
  '  globalThis.dispatchEvent = event => dispatchLocalEvent(globalThis, event, true);',
  '  const location = Object.create(null);',
  '  for (const key of ["href", "origin", "protocol", "host", "hostname", "port", "pathname", "search", "hash"]) {',
  '    Object.defineProperty(location, key, { enumerable: true, get: () => rpc({ op: "location.get", key }), set: value => rpc({ op: "location.set", key, value: String(value) }) });',
  '  }',
  '  location.assign = value => rpc({ op: "navigate", url: String(value) });',
  '  location.replace = location.assign;',
  '  location.reload = () => rpc({ op: "navigate", url: rpc({ op: "location.get", key: "href" }) });',
  '  globalThis.location = location;',
  '  Object.defineProperty(globalThis, "navigator", { configurable: true, enumerable: true, writable: true, value: Object.freeze({ userAgent: "Aurora Android", language: "es", languages: ["es"], platform: "Android", onLine: true, sendBeacon(url, data = null) { try { if (pendingBeaconCount >= 16 || data != null && !(typeof data === "string" || data instanceof Blob || data instanceof FormData || data instanceof URLSearchParams || data instanceof ArrayBuffer || ArrayBuffer.isView(data))) return false; const request = new Request(String(url), { method: "POST", body: data, mode: "no-cors", credentials: "same-origin" }), length = request._bodyBytes?.length ?? 0; if (length > 65536 || queuedBeaconBytes + length > 65536) return false; pendingBeaconCount++; queuedBeaconBytes += length; const release = () => { pendingBeaconCount = Math.max(0, pendingBeaconCount - 1); queuedBeaconBytes = Math.max(0, queuedBeaconBytes - length); }; fetch(request).then(release, release); return true; } catch { return false; } } }) });',
  '  const viewportProperties = ["innerWidth", "innerHeight", "outerWidth", "outerHeight", "scrollX", "scrollY", "pageXOffset", "pageYOffset", "devicePixelRatio"];',
  '  for (const key of viewportProperties) Object.defineProperty(globalThis, key, { configurable: true, enumerable: true, get: () => rpc({ op: "window.get", key }) });',
  '  function scrollRequest(args, relative) { let left = null, top = null, behavior = "auto"; const first = args[0]; if (first && typeof first === "object") { if (first.left != null) left = Number(first.left); if (first.top != null) top = Number(first.top); behavior = String(first.behavior || "auto"); } else { if (first != null) left = Number(first); if (args[1] != null) top = Number(args[1]); } rpc({ op: "window.scroll", left, top, relative, behavior }); }',
  '  globalThis.scrollTo = globalThis.scroll = (...args) => scrollRequest(args, false);',
  '  globalThis.scrollBy = (...args) => scrollRequest(args, true);',
  '  globalThis.performance = Object.freeze({ now: () => rpc({ op: "performance.now" }) });',
  '  globalThis.queueMicrotask = callback => { if (typeof callback !== "function") throw new TypeError("queueMicrotask requires a function"); Promise.resolve().then(callback); };',
  '  function cssEscape(value) { const source = String(value); let result = ""; for (let index = 0; index < source.length; index++) { const code = source.charCodeAt(index), char = source[index]; if (code === 0) { result += "\\uFFFD"; continue; } if ((code >= 1 && code <= 31) || code === 127 || index === 0 && code >= 48 && code <= 57 || index === 1 && code >= 48 && code <= 57 && source[0] === "-") { result += "\\\\" + code.toString(16) + " "; continue; } if (index === 0 && char === "-" && source.length === 1) { result += "\\\\-"; continue; } if (code >= 128 || char === "-" || char === "_" || /[a-zA-Z0-9]/.test(char)) result += char; else result += "\\\\" + char; } return result; }',
  '  globalThis.CSS = Object.freeze({ supports: (...args) => rpc({ op: "css.supports", args: args.map(value => String(value)) }), escape: cssEscape, registerProperty: options => { rpc({ op: "css.registerProperty", options: encode(options) }); } });',
  '  globalThis.alert = value => rpc({ op: "dialog.alert", value: String(value ?? "") });',
  '  globalThis.confirm = value => rpc({ op: "dialog.confirm", value: String(value ?? "") });',
  '  globalThis.prompt = value => { rpc({ op: "dialog.prompt", value: String(value ?? "") }); return null; };',
  '  const decodeFormComponent = input => { const source = String(input), bytes = []; for (let offset = 0; offset < source.length;) { if (source[offset] === "+") { bytes.push(32); offset++; continue; } if (source[offset] === "%" && /^[0-9a-f]{2}$/i.test(source.slice(offset + 1, offset + 3))) { bytes.push(parseInt(source.slice(offset + 1, offset + 3), 16)); offset += 3; continue; } const code = source.codePointAt(offset), character = String.fromCodePoint(code); bytes.push(...encodeUtf8(character)); offset += character.length; } return decodeUtf8(new Uint8Array(bytes)); };',
  '  class URLSearchParams {',
  '    constructor(init = "") { this._entries = []; this._changed = null; if (typeof init === "string") { const source = init.replace(/^\\?/, ""); for (const part of source ? source.split("&") : []) { if (!part) continue; const at = part.indexOf("="); this._entries.push([decodeFormComponent(at < 0 ? part : part.slice(0, at)), decodeFormComponent(at < 0 ? "" : part.slice(at + 1))]); } } else if (init && typeof init[Symbol.iterator] === "function") for (const [key, value] of init) this._entries.push([String(key), String(value)]); else if (init && typeof init === "object") for (const key of Object.keys(init)) this._entries.push([key, String(init[key])]); }',
  '    get size() { return this._entries.length; }',
  '    _notify() { if (this._changed) this._changed(); }',
  '    append(key, value) { this._entries.push([String(key), String(value)]); this._notify(); }',
  '    set(key, value) { key = String(key); const index = this._entries.findIndex(item => item[0] === key); this._entries = this._entries.filter(item => item[0] !== key); const pair = [key, String(value)]; if (index < 0) this._entries.push(pair); else this._entries.splice(index, 0, pair); this._notify(); }',
  '    get(key) { const found = this._entries.find(item => item[0] === String(key)); return found ? found[1] : null; }',
  '    getAll(key) { return this._entries.filter(item => item[0] === String(key)).map(item => item[1]); }',
  '    has(key) { return this._entries.some(item => item[0] === String(key)); }',
  '    delete(key) { this._entries = this._entries.filter(item => item[0] !== String(key)); this._notify(); }',
  '    sort() { this._entries.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0); this._notify(); }',
  '    toString() { return this._entries.map(item => encodeURIComponent(item[0]).replace(/%20/g, "+") + "=" + encodeURIComponent(item[1]).replace(/%20/g, "+")).join("&"); }',
  '    entries() { return this._entries[Symbol.iterator](); } keys() { return this._entries.map(item => item[0])[Symbol.iterator](); } values() { return this._entries.map(item => item[1])[Symbol.iterator](); }',
  '    forEach(callback, thisArg) { for (const [key, value] of this._entries) callback.call(thisArg, value, key, this); } [Symbol.iterator]() { return this.entries(); }',
  '  }',
  '  Object.defineProperty(URLSearchParams.prototype, Symbol.toStringTag, { value: "URLSearchParams" });',
  '  const objectUrlRegistry = new Map(); let objectUrlByteCount = 0, objectUrlSequence = 0;',
  '  const blobImageDecodes = new Map();',
  '  class URL {',
  '    constructor(input, base) { this._base = base == null ? location.href : String(base); this._read(String(input)); }',
  '    _read(input) { const data = rpc({ op: "url.parse", input, base: this._base }); if (!data || data.error) throw new TypeError("Invalid URL"); for (const key of ["href", "origin", "protocol", "host", "hostname", "port", "pathname", "search", "hash"]) this["_" + key] = data[key]; this.searchParams = new URLSearchParams(this._search); this.searchParams._changed = () => { const next = this._href.split("#")[0].split("?")[0] + (this.searchParams.toString() ? "?" + this.searchParams.toString() : "") + this._hash; this._read(next); }; }',
  '    _change(next) { this._read(String(next)); }',
  '    get href() { return this._href; } set href(value) { this._change(value); }',
  '    get origin() { return this._origin; } get protocol() { return this._protocol; } set protocol(value) { this._change(String(value).replace(/:?$/, ":") + this._href.slice(this._protocol.length)); }',
  '    get host() { return this._host; } set host(value) { this._change(this._protocol + "//" + value + this._pathname + this._search + this._hash); }',
  '    get hostname() { return this._hostname; } set hostname(value) { this.host = String(value) + (this._port ? ":" + this._port : ""); }',
  '    get port() { return this._port; } set port(value) { this.host = this._hostname + (value ? ":" + value : ""); }',
  '    get pathname() { return this._pathname; } set pathname(value) { this._change(this._protocol + "//" + this._host + (String(value).startsWith("/") ? value : "/" + value) + this._search + this._hash); }',
  '    get search() { return this._search; } set search(value) { const search = String(value); this._change(this._href.split("#")[0].split("?")[0] + (search && search !== "?" ? (search.startsWith("?") ? search : "?" + search) : "") + this._hash); }',
  '    get hash() { return this._hash; } set hash(value) { const hash = String(value); this._change(this._href.split("#")[0] + (hash && hash !== "#" ? (hash.startsWith("#") ? hash : "#" + hash) : "")); }',
  '    toString() { return this._href; } toJSON() { return this._href; } static canParse(input, base) { try { new URL(input, base); return true; } catch { return false; } } static parse(input, base) { try { return new URL(input, base); } catch { return null; } }',
  '    static createObjectURL(value) { if (!(value instanceof Blob)) throw new TypeError("URL.createObjectURL requires a Blob"); if (objectUrlRegistry.size >= 64 || objectUrlByteCount + value.size > 2097152) throw new DOMException("Android object URL budget exceeded", "QuotaExceededError"); const bytes = getRandomValues(new Uint8Array(16)); const id = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("") + "-" + (++objectUrlSequence).toString(36); const origin = location.origin || "null"; const href = "blob:" + origin + "/" + id; objectUrlRegistry.set(href, value); objectUrlByteCount += value.size; return href; }',
  '    static revokeObjectURL(input) { let href; try { href = new URL(String(input)).href; } catch { return; } const blob = objectUrlRegistry.get(href); if (!blob) return; objectUrlRegistry.delete(href); blobImageDecodes.delete(href); objectUrlByteCount = Math.max(0, objectUrlByteCount - blob.size); }',
  '  }',
  '  globalThis.URLSearchParams = URLSearchParams; globalThis.URL = URL;',
  '  class FormData {',
  '    constructor(form, submitter) { this._entries = []; if (form == null) return; if (!Number.isSafeInteger(form.__auroraNodeId) || String(form.tagName).toLowerCase() !== "form") throw new TypeError("FormData constructor requires a form element"); this._entries = rpc({ op: "form.entries", id: form.__auroraNodeId, submitter: submitter === undefined ? null : encode(submitter) }); dispatchLocalEvent(form, new FormDataEvent("formdata", { formData: this }), false); }',
  '    append(name, value, filename) { if (this._entries.length >= 1024) throw new RangeError("Android FormData is limited to 1,024 entries"); name = String(name); if (name.length > 8192) throw new TypeError("Android FormData field name is too long"); const isBlob = value instanceof Blob; const entry = [name, isBlob ? value : String(value)]; if (isBlob) { const fileName = filename === undefined ? value instanceof File ? value.name : "blob" : String(filename); if (fileName.length > 4096) throw new TypeError("Android FormData filename is too long"); entry.push(fileName); } this._entries.push(entry); }',
  '    set(name, value, filename) { name = String(name); if (name.length > 8192) throw new TypeError("Android FormData field name is too long"); const isBlob = value instanceof Blob; const pair = [name, isBlob ? value : String(value)]; if (isBlob) { const fileName = filename === undefined ? value instanceof File ? value.name : "blob" : String(filename); if (fileName.length > 4096) throw new TypeError("Android FormData filename is too long"); pair.push(fileName); } const index = this._entries.findIndex(item => item[0] === name); if (index < 0 && this._entries.length >= 1024) throw new RangeError("Android FormData is limited to 1,024 entries"); if (index < 0) this._entries.push(pair); else { this._entries = this._entries.filter(item => item[0] !== name); this._entries.splice(index, 0, pair); } }',
  '    get(name) { const pair = this._entries.find(item => item[0] === String(name)); return pair ? pair[1] : null; } getAll(name) { return this._entries.filter(item => item[0] === String(name)).map(item => item[1]); }',
  '    has(name) { return this._entries.some(item => item[0] === String(name)); } delete(name) { this._entries = this._entries.filter(item => item[0] !== String(name)); }',
  '    entries() { return this._entries.map(item => [item[0], item[1]])[Symbol.iterator](); } keys() { return this._entries.map(item => item[0])[Symbol.iterator](); } values() { return this._entries.map(item => item[1])[Symbol.iterator](); }',
  '    forEach(callback, thisArg) { for (const [name, value] of this._entries) callback.call(thisArg, value, name, this); } [Symbol.iterator]() { return this.entries(); }',
  '  }',
  '  globalThis.FormData = FormData;',
  '  let nextFormDataBoundary = 1;',
  '  function encodeFormData(form) {',
  '    if (form._entries.length > 1024) throw new TypeError("Android FormData is limited to 1,024 entries");',
  '    const boundary = "----AuroraFormData-" + (nextFormDataBoundary++).toString(36) + "-" + Math.random().toString(36).slice(2);',
  '    const chunks = []; let length = 0;',
  '    const append = bytes => { if (length + bytes.length > 524288) throw new TypeError("Android FormData body exceeds the 512 KiB limit"); chunks.push(bytes); length += bytes.length; };',
  '    const quote = value => String(value).replace(/[\\r\\n\\\\"]/g, character => "%" + character.charCodeAt(0).toString(16).toUpperCase());',
  '    for (const [name, value, filename] of form._entries) {',
  '      const blob = value instanceof Blob, header = "--" + boundary + "\\r\\nContent-Disposition: form-data; name=\\"" + quote(name) + "\\"" + (blob ? "; filename=\\"" + quote(filename ?? "blob") + "\\"\\r\\nContent-Type: " + (value.type || "application/octet-stream") : "") + "\\r\\n\\r\\n";',
  '      append(encodeUtf8(header)); if (blob) { const bytes = blobBytes.get(value); if (bytes.length > 524288 - length) throw new TypeError("Android FormData body exceeds the 512 KiB limit"); append(bytes); } else append(encodeUtf8Limited(value, 524288 - length)); append(encodeUtf8("\\r\\n"));',
  '    }',
  '    append(encodeUtf8("--" + boundary + "--\\r\\n"));',
  '    const bytes = new Uint8Array(length); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }',
  '    return { boundary, bytes };',
  '  }',
  '  const blobBytes = new WeakMap(); const fileMetadata = new WeakMap(); const responseBytes = new WeakMap();',
  '  const encodeUtf8 = (value, limit = Infinity) => { const source = String(value); let size = 0; for (const character of source) { let code = character.codePointAt(0); if (code >= 0xD800 && code <= 0xDFFF) code = 0xFFFD; size += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4; if (size > limit) throw new TypeError("Android binary body exceeds the 512 KiB limit"); } const bytes = new Uint8Array(size); let offset = 0; for (const character of source) { let code = character.codePointAt(0); if (code >= 0xD800 && code <= 0xDFFF) code = 0xFFFD; if (code < 0x80) bytes[offset++] = code; else if (code < 0x800) { bytes[offset++] = 0xC0 | code >> 6; bytes[offset++] = 0x80 | code & 0x3F; } else if (code < 0x10000) { bytes[offset++] = 0xE0 | code >> 12; bytes[offset++] = 0x80 | code >> 6 & 0x3F; bytes[offset++] = 0x80 | code & 0x3F; } else { bytes[offset++] = 0xF0 | code >> 18; bytes[offset++] = 0x80 | code >> 12 & 0x3F; bytes[offset++] = 0x80 | code >> 6 & 0x3F; bytes[offset++] = 0x80 | code & 0x3F; } } return bytes; };',
  '  const encodeUtf8Limited = (value, limit) => encodeUtf8(value, limit);',
  '  const decodeUtf8 = bytes => {',
  '    const chars = []; let output = "";',
  '    const flush = () => { if (chars.length) { output += String.fromCharCode(...chars); chars.length = 0; } };',
  '    const push = code => { if (code <= 0xFFFF) chars.push(code); else { code -= 0x10000; chars.push(0xD800 | code >> 10, 0xDC00 | code & 0x3FF); } if (chars.length >= 8192) flush(); };',
  '    const continuation = value => (value & 0xC0) === 0x80;',
  '    for (let index = 0; index < bytes.length;) {',
  '      const first = bytes[index++]; let code = 0xFFFD;',
  '      if (first < 0x80) code = first;',
  '      else if (first >= 0xC2 && first <= 0xDF && index < bytes.length && continuation(bytes[index])) code = ((first & 0x1F) << 6) | (bytes[index++] & 0x3F);',
  '      else if (first >= 0xE0 && first <= 0xEF && index < bytes.length) {',
  '        const second = bytes[index];',
  '        if (continuation(second) && !(first === 0xE0 && second < 0xA0) && !(first === 0xED && second >= 0xA0)) {',
  '          index++;',
  '          if (index < bytes.length && continuation(bytes[index])) { const third = bytes[index++]; code = ((first & 0x0F) << 12) | ((second & 0x3F) << 6) | (third & 0x3F); }',
  '        }',
  '      } else if (first >= 0xF0 && first <= 0xF4 && index < bytes.length) {',
  '        const second = bytes[index];',
  '        if (continuation(second) && !(first === 0xF0 && second < 0x90) && !(first === 0xF4 && second > 0x8F)) {',
  '          index++;',
  '          if (index < bytes.length && continuation(bytes[index])) { const third = bytes[index++];',
  '            if (index < bytes.length && continuation(bytes[index])) { const fourth = bytes[index++]; code = ((first & 7) << 18) | ((second & 0x3F) << 12) | ((third & 0x3F) << 6) | (fourth & 0x3F); }',
  '          }',
  '        }',
  '      }',
  '      push(code);',
  '    }',
  '    flush(); return output;',
  '  };',
  '  class TextEncoder { get encoding() { return "utf-8"; } encode(input = "") { return encodeUtf8(String(input)); } encodeInto(input, destination) { if (!(destination instanceof Uint8Array)) throw new TypeError("TextEncoder.encodeInto requires a Uint8Array destination"); const source = String(input), target = destination; let read = 0, written = 0; for (const character of source) { const bytes = encodeUtf8(character); if (written + bytes.length > target.length) break; target.set(bytes, written); written += bytes.length; read += character.length; } return { read, written }; } } Object.defineProperty(TextEncoder.prototype, Symbol.toStringTag, { value: "TextEncoder" }); globalThis.TextEncoder = TextEncoder; let TextDecoder;',
  '  const decodeBase64 = input => { const text = String(input); if (text.length % 4 !== 0) throw new TypeError("Invalid binary response encoding"); const padding = text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0; const bytes = new Uint8Array(text.length / 4 * 3 - padding); let output = 0; for (let index = 0; index < text.length; index += 4) { const a = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".indexOf(text[index]), b = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".indexOf(text[index + 1]), c = text[index + 2] === "=" ? 0 : "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".indexOf(text[index + 2]), d = text[index + 3] === "=" ? 0 : "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".indexOf(text[index + 3]); if (a < 0 || b < 0 || c < 0 || d < 0) throw new TypeError("Invalid binary response encoding"); const value = (a << 18) | (b << 12) | (c << 6) | d; if (output < bytes.length) bytes[output++] = value >> 16; if (output < bytes.length) bytes[output++] = value >> 8; if (output < bytes.length) bytes[output++] = value; } return bytes; };',
  '  const secureContext = () => { const protocol = String(location.protocol).toLowerCase(), host = String(location.hostname).toLowerCase().replace(/^\\[|\\]$/g, "").replace(/\\.$/, ""); if (protocol === "https:" || protocol === "wss:") return true; if (protocol !== "http:") return false; if (host === "localhost" || host.endsWith(".localhost") || host === "::1") return true; const parts = host.split("."); return parts.length === 4 && Number(parts[0]) === 127 && parts.every(part => /^\\d{1,3}$/.test(part) && Number(part) <= 255); };',
  '  const typedArrayTagGetter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), Symbol.toStringTag)?.get;',
  '  const integerTypedArrayTags = new Set(["Int8Array", "Uint8Array", "Uint8ClampedArray", "Int16Array", "Uint16Array", "Int32Array", "Uint32Array", "BigInt64Array", "BigUint64Array"]);',
  '  const getRandomValues = view => { if (!ArrayBuffer.isView(view) || !typedArrayTagGetter || !integerTypedArrayTags.has(typedArrayTagGetter.call(view))) throw new TypeError("Crypto.getRandomValues requires an integer TypedArray"); if (view.byteLength > 65536) throw new DOMException("The requested byte length exceeds 65,536 bytes", "QuotaExceededError"); const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength); for (let offset = 0; offset < bytes.length; offset += 24576) { const length = Math.min(bytes.length - offset, 24576); const encoded = rpc({ op: "crypto.randomBytes", length }); const random = decodeBase64(encoded); if (random.length !== length) throw new Error("Android secure random source returned the wrong byte count"); bytes.set(random, offset); } return view; };',
  '  const randomUUID = () => { if (!secureContext()) throw new DOMException("Crypto.randomUUID requires a secure context", "SecurityError"); const bytes = getRandomValues(new Uint8Array(16)); bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128; const hex = Array.from(bytes, value => value.toString(16).padStart(2, "0")); return hex.slice(0, 4).join("") + "-" + hex.slice(4, 6).join("") + "-" + hex.slice(6, 8).join("") + "-" + hex.slice(8, 10).join("") + "-" + hex.slice(10).join(""); };',
  '  const subtleDigest = (algorithm, data) => { try { const rawName = typeof algorithm === "string" ? algorithm : algorithm && typeof algorithm === "object" ? algorithm.name : ""; const name = String(rawName).toUpperCase(); if (!["SHA-1", "SHA-256", "SHA-384", "SHA-512"].includes(name)) throw new DOMException("Unsupported Web Crypto digest algorithm", "NotSupportedError"); let bytes; if (data instanceof ArrayBuffer) bytes = new Uint8Array(data.slice(0)); else if (ArrayBuffer.isView(data)) bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice(); else throw new TypeError("SubtleCrypto.digest requires a BufferSource"); if (bytes.byteLength > 524288) throw new DOMException("Android Web Crypto digest input exceeds 512 KiB", "OperationError"); const id = rpc({ op: "crypto.digest.start", algorithm: name, length: bytes.byteLength }); try { for (let offset = 0; offset < bytes.length; offset += 8190) { const end = Math.min(bytes.length, offset + 8190); const chunk = bytes.subarray(offset, end); rpc({ op: "crypto.digest.chunk", id, offset, length: chunk.length, data: encodeBase64(chunk) }); } const result = decodeBase64(rpc({ op: "crypto.digest.finish", id })); return Promise.resolve(result.buffer); } catch (error) { try { rpc({ op: "crypto.digest.release", id }); } catch {} throw error; } } catch (error) { return Promise.reject(error); } };',
  '  const cryptoSubtle = Object.freeze({ digest: subtleDigest, get [Symbol.toStringTag]() { return "SubtleCrypto"; } });',
  '  const cryptoObject = {}; Object.defineProperty(cryptoObject, Symbol.toStringTag, { value: "Crypto" }); Object.defineProperties(cryptoObject, { getRandomValues: { value: getRandomValues }, randomUUID: { get: () => secureContext() ? randomUUID : undefined }, subtle: { get: () => secureContext() ? cryptoSubtle : undefined } }); Object.freeze(cryptoObject); globalThis.crypto = cryptoObject; Object.defineProperty(globalThis, "isSecureContext", { configurable: true, enumerable: true, get: secureContext });',
  '  const encodeBase64 = bytes => { let encoded = ""; for (let start = 0; start < bytes.length; start += 3072) { const end = Math.min(bytes.length, start + 3072); let chunk = ""; for (let index = start; index < end; index += 3) { const first = bytes[index] & 255, hasSecond = index + 1 < end, hasThird = index + 2 < end, second = hasSecond ? bytes[index + 1] & 255 : 0, third = hasThird ? bytes[index + 2] & 255 : 0; chunk += "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"[first >> 2] + "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"[((first & 3) << 4) | (second >> 4)] + (hasSecond ? "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"[((second & 15) << 2) | (third >> 6)] : "=") + (hasThird ? "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"[third & 63] : "="); } encoded += chunk; } return encoded; };',
  '  TextDecoder = class TextDecoder { constructor(label = "utf-8", options = {}) { const encodingLabel = String(label), fatal = !!options?.fatal, ignoreBOM = !!options?.ignoreBOM, created = rpc({ op: "text.decoder.create", label: encodingLabel, fatal, ignoreBOM }); this._id = created.id; this._label = encodingLabel; this._encoding = created.encoding; this._fatal = fatal; this._ignoreBOM = ignoreBOM; } get encoding() { return this._encoding; } get fatal() { return this._fatal; } get ignoreBOM() { return this._ignoreBOM; } decode(input, options = {}) { let source; if (input === undefined) source = new Uint8Array(0); else if (input instanceof ArrayBuffer) { if (input.byteLength > 524288) throw new TypeError("Android TextDecoder input exceeds 512 KiB"); source = new Uint8Array(input.slice(0)); } else if (ArrayBuffer.isView(input)) { if (input.byteLength > 524288) throw new TypeError("Android TextDecoder input exceeds 512 KiB"); source = new Uint8Array(input.buffer, input.byteOffset, input.byteLength).slice(); } else throw new TypeError("TextDecoder.decode requires a BufferSource"); const stream = !!options?.stream, output = []; if (!source.length) return rpc({ op: "text.decoder.decode", id: this._id, label: this._label, fatal: this._fatal, ignoreBOM: this._ignoreBOM, stream, length: 0, data: "" }); for (let offset = 0; offset < source.length; offset += 8190) { const end = Math.min(source.length, offset + 8190), chunk = source.subarray(offset, end); output.push(rpc({ op: "text.decoder.decode", id: this._id, label: this._label, fatal: this._fatal, ignoreBOM: this._ignoreBOM, stream: stream || end < source.length, length: chunk.length, data: encodeBase64(chunk) })); } return output.join(""); } };',
  'Object.defineProperty(TextDecoder.prototype, Symbol.toStringTag, { value: "TextDecoder" }); globalThis.TextDecoder = TextDecoder;',
  '  const streamToken = Object.freeze({});',
  '  class ReadableStreamDefaultController { constructor(token, stream) { if (token !== streamToken) throw new TypeError("Illegal constructor"); this._stream = stream; } get desiredSize() { return this._stream._state === "readable" ? 1 - this._stream._queue.length : null; } enqueue(chunk) { const stream = this._stream; if (stream._state !== "readable") throw new TypeError("Cannot enqueue into a closed stream"); stream._enqueueCount++; if (stream._pendingReads.length) stream._pendingReads.shift().resolve({ value: chunk, done: false }); else stream._queue.push(chunk); stream._pull(); } close() { const stream = this._stream; if (stream._state !== "readable") throw new TypeError("ReadableStream is already closed"); stream._state = "closed"; if (!stream._queue.length) stream._resolveClosed(); while (stream._pendingReads.length) stream._pendingReads.shift().resolve({ value: undefined, done: true }); } error(reason) { const stream = this._stream; if (stream._state !== "readable") return; stream._state = "errored"; stream._error = reason; stream._queue.length = 0; stream._rejectClosed(reason); while (stream._pendingReads.length) stream._pendingReads.shift().reject(reason); } }',
  '  class ReadableStreamDefaultReader { constructor(token, stream) { if (token !== streamToken || stream.locked) throw new TypeError("ReadableStream is already locked"); this._stream = stream; stream._reader = this; } get closed() { return this._stream ? this._stream._closedPromise : Promise.reject(new TypeError("Reader lock has been released")); } read() { const stream = this._stream; if (!stream) return Promise.reject(new TypeError("Reader lock has been released")); stream._disturbed = true; if (stream._state === "errored") return Promise.reject(stream._error); if (stream._queue.length) { const value = stream._queue.shift(); if (stream._state === "closed" && !stream._queue.length) stream._resolveClosed(); if (stream._state === "readable") stream._pull(); return Promise.resolve({ value, done: false }); } if (stream._state === "closed") return Promise.resolve({ value: undefined, done: true }); return new Promise((resolve, reject) => { stream._pendingReads.push({ resolve, reject }); stream._pull(); }); } cancel(reason) { const stream = this._stream; return stream ? stream._cancel(reason) : Promise.reject(new TypeError("Reader lock has been released")); } releaseLock() { const stream = this._stream; if (!stream) return; if (stream._pendingReads.length) throw new TypeError("Cannot release a reader with pending reads"); stream._reader = null; this._stream = null; } get [Symbol.toStringTag]() { return "ReadableStreamDefaultReader"; } }',
  '  class ReadableStream { constructor(source = {}, strategy = {}) { if (source == null || typeof source !== "object") throw new TypeError("ReadableStream source must be an object"); if (source.type != null && source.type !== "bytes") throw new RangeError("Unsupported ReadableStream type"); this._source = source; this._strategy = strategy ?? {}; this._state = "readable"; this._error = undefined; this._queue = []; this._pendingReads = []; this._reader = null; this._pulling = false; this._started = false; this._enqueueCount = 0; this._disturbed = false; this._controller = new ReadableStreamDefaultController(streamToken, this); this._closedPromise = new Promise((resolve, reject) => { this._resolveClosed = resolve; this._rejectClosed = reject; }); this._closedPromise.catch(() => {}); try { const started = typeof source.start === "function" ? source.start(this._controller) : undefined; Promise.resolve(started).then(() => { this._started = true; this._pull(); }, error => this._controller.error(error)); } catch (error) { this._controller.error(error); } } get locked() { return this._reader !== null; } get [Symbol.toStringTag]() { return "ReadableStream"; } getReader(options = undefined) { if (options?.mode === "byob") throw new TypeError("BYOB readers are not supported by Android Aurora"); if (options && options.mode != null) throw new TypeError("Unsupported ReadableStream reader mode"); return new ReadableStreamDefaultReader(streamToken, this); } cancel(reason) { if (this.locked) return Promise.reject(new TypeError("Cannot cancel a locked stream")); return this._cancel(reason); } _cancel(reason) { if (this._state !== "readable") return Promise.resolve(); this._disturbed = true; this._state = "closed"; this._queue.length = 0; this._resolveClosed(); while (this._pendingReads.length) this._pendingReads.shift().resolve({ value: undefined, done: true }); try { return Promise.resolve(typeof this._source.cancel === "function" ? this._source.cancel(reason) : undefined); } catch (error) { return Promise.reject(error); } } _pull() { if (!this._started || this._pulling || this._state !== "readable" || !this._pendingReads.length || typeof this._source.pull !== "function") return; this._pulling = true; const before = this._enqueueCount; Promise.resolve().then(() => this._source.pull(this._controller)).then(() => { this._pulling = false; if (this._enqueueCount > before && this._pendingReads.length) this._pull(); }, error => { this._pulling = false; this._controller.error(error); }); } [Symbol.asyncIterator]() { const reader = this.getReader(); return { next: () => reader.read(), return: async () => { await reader.cancel(); reader.releaseLock(); return { value: undefined, done: true }; }, [Symbol.asyncIterator]() { return this; } }; } static from(iterable) { const iterator = iterable?.[Symbol.asyncIterator]?.() ?? iterable?.[Symbol.iterator]?.(); if (!iterator) throw new TypeError("ReadableStream.from expects an iterable"); return new ReadableStream({ async pull(controller) { const result = await iterator.next(); if (result.done) controller.close(); else controller.enqueue(result.value); }, cancel(reason) { return typeof iterator.return === "function" ? iterator.return(reason) : undefined; } }); } }',
  '  ReadableStream.prototype.tee = function() { if (this.locked) throw new TypeError("ReadableStream is already locked"); const cloneBytes = this._source.type === "bytes"; const reader = this.getReader(); const controllers = [null, null], canceled = [false, false], reasons = [undefined, undefined], cancelWaiters = [[], []]; let reading = false, finished = false; const settleCancel = (value, error) => { for (let index = 0; index < 2; index++) { const waiters = cancelWaiters[index].splice(0); for (const waiter of waiters) error ? waiter.reject(error) : waiter.resolve(value); } }; const release = () => { if (!reader._stream) return; try { reader.releaseLock(); } catch (_) {} }; const closeBranches = () => { for (let index = 0; index < 2; index++) if (!canceled[index]) controllers[index].close(); }; const fail = reason => { if (finished) return; finished = true; for (let index = 0; index < 2; index++) if (!canceled[index]) controllers[index].error(reason); let cancellation; try { cancellation = reader.cancel(reason); } catch (error) { release(); settleCancel(undefined, error); return; } Promise.resolve(cancellation).then(() => { release(); settleCancel(undefined); }, error => { release(); settleCancel(undefined, error); }); }; const sizeOf = value => { if (typeof value === "string") return Math.min(value.length * 2, 524289); if (value instanceof ArrayBuffer) return value.byteLength; if (ArrayBuffer.isView(value)) return value.byteLength; if (value instanceof Blob) return value.size; return 0; }; const tooLarge = (stream, next) => { if (stream._pendingReads.length) return false; if (stream._queue.length >= 1024) return true; let size = sizeOf(next); for (const value of stream._queue) { size += sizeOf(value); if (size > 524288) return true; } return size > 524288; }; const cancelBranch = (index, reason) => new Promise((resolve, reject) => { canceled[index] = true; reasons[index] = reason; cancelWaiters[index].push({ resolve, reject }); if (!canceled[0] || !canceled[1]) return; if (finished) { release(); settleCancel(undefined); return; } finished = true; let cancellation; try { cancellation = reader.cancel(reasons); } catch (error) { release(); settleCancel(undefined, error); return; } Promise.resolve(cancellation).then(value => { release(); settleCancel(value); }, error => { release(); settleCancel(undefined, error); }); }); const pullBranch = index => { if (reading || finished || canceled[index]) return; reading = true; return reader.read().then(result => { reading = false; if (finished) return; if (result.done) { finished = true; closeBranches(); release(); settleCancel(undefined); return; } for (let branch = 0; branch < 2; branch++) { if (canceled[branch]) continue; const stream = controllers[branch]._stream; if (tooLarge(stream, result.value)) { fail(new RangeError("ReadableStream tee branch exceeded its 512 KiB buffer limit")); return; } controllers[branch].enqueue(cloneBytes && ArrayBuffer.isView(result.value) ? new Uint8Array(result.value.buffer, result.value.byteOffset, result.value.byteLength).slice() : result.value); } }, error => { reading = false; if (finished) return; finished = true; for (let branch = 0; branch < 2; branch++) if (!canceled[branch]) controllers[branch].error(error); release(); settleCancel(undefined, error); }); }; return [0, 1].map(index => new ReadableStream({ start(controller) { controllers[index] = controller; }, pull() { return pullBranch(index); }, cancel(reason) { return cancelBranch(index, reason); } })); };',
  '  ReadableStream.prototype.pipeTo = function(destination, options = {}) { if (!(destination instanceof WritableStream)) return Promise.reject(new TypeError("pipeTo destination must be a WritableStream")); if (this.locked || destination.locked) return Promise.reject(new TypeError("pipeTo streams must be unlocked")); if (options?.signal != null) return Promise.reject(new TypeError("Android pipeTo does not support AbortSignal options")); const preventClose = !!options?.preventClose, preventAbort = !!options?.preventAbort, preventCancel = !!options?.preventCancel; let reader, writer; try { reader = this.getReader(); writer = destination.getWriter(); } catch (error) { if (reader) { try { reader.releaseLock(); } catch (_) {} } return Promise.reject(error); } return (async () => { try { while (true) { const result = await reader.read(); if (result.done) { if (!preventClose) await writer.close(); return; } await writer.write(result.value); } } catch (error) { if (!preventAbort) { try { await writer.abort(error); } catch (_) {} } if (!preventCancel) { try { await reader.cancel(error); } catch (_) {} } throw error; } finally { try { reader.releaseLock(); } catch (_) {} try { writer.releaseLock(); } catch (_) {} } })(); }; ReadableStream.prototype.pipeThrough = function(transform, options = {}) { if (options?.signal != null) throw new TypeError("Android pipeThrough does not support AbortSignal options"); if (!transform || !(transform.readable instanceof ReadableStream) || !(transform.writable instanceof WritableStream)) throw new TypeError("pipeThrough requires readable and writable streams"); if (this.locked || transform.readable.locked || transform.writable.locked) throw new TypeError("pipeThrough streams must be unlocked"); const piping = this.pipeTo(transform.writable, options); piping.catch(() => {}); return transform.readable; };',
  '  const writableToken = Object.freeze({}); class WritableStreamDefaultController { constructor(token, stream) { if (token !== writableToken) throw new TypeError("Illegal constructor"); this._stream = stream; this._abortController = new AbortController(); this.signal = this._abortController.signal; } error(reason) { this._stream._errorStream(reason); } } class WritableStreamDefaultWriter { constructor(token, stream) { if (token !== writableToken || stream.locked) throw new TypeError("WritableStream is already locked"); this._stream = stream; stream._writer = this; this._readyPromise = Promise.resolve(); this._readySettled = true; stream._updateReady(); } get desiredSize() { return this._stream ? this._stream._desiredSize() : null; } get ready() { return this._stream ? this._readyPromise : Promise.reject(new TypeError("Writer lock has been released")); } get closed() { return this._stream ? this._stream._closedPromise : Promise.reject(new TypeError("Writer lock has been released")); } write(chunk) { return this._stream ? this._stream._write(chunk) : Promise.reject(new TypeError("Writer lock has been released")); } close() { return this._stream ? this._stream._close() : Promise.reject(new TypeError("Writer lock has been released")); } abort(reason) { return this._stream ? this._stream._abort(reason) : Promise.reject(new TypeError("Writer lock has been released")); } releaseLock() { const stream = this._stream; if (!stream) return; if (stream._writing || stream._queue.length || stream._state === "closing") throw new TypeError("Cannot release writer with pending writes"); stream._writer = null; this._stream = null; } get [Symbol.toStringTag]() { return "WritableStreamDefaultWriter"; } } class WritableStream { constructor(sink = {}, strategy = {}) { if (sink == null || typeof sink !== "object") throw new TypeError("WritableStream sink must be an object"); this._sink = sink; this._strategy = strategy ?? {}; const highWaterMark = Number(this._strategy.highWaterMark ?? 1); if (!Number.isFinite(highWaterMark) || highWaterMark < 0) throw new RangeError("Invalid WritableStream highWaterMark"); this._highWaterMark = highWaterMark; this._queue = []; this._queueBytes = 0; this._writing = false; this._currentWrite = null; this._writer = null; this._state = "writable"; this._error = undefined; this._started = false; this._closePromise = null; this._closeResolve = null; this._closeReject = null; this._controller = new WritableStreamDefaultController(writableToken, this); this._closedPromise = new Promise((resolve, reject) => { this._closedResolve = resolve; this._closedReject = reject; }); this._closedPromise.catch(() => {}); let started; try { started = typeof sink.start === "function" ? sink.start(this._controller) : undefined; } catch (error) { this._errorStream(error); return; } Promise.resolve(started).then(() => { this._started = true; this._drain(); }, error => this._errorStream(error)); } get locked() { return this._writer !== null; } get [Symbol.toStringTag]() { return "WritableStream"; } getWriter() { return new WritableStreamDefaultWriter(writableToken, this); } _desiredSize() { if (this._state !== "writable") return null; return this._highWaterMark - this._queue.length - (this._writing ? 1 : 0); } _updateReady() { const writer = this._writer; if (!writer) return; if (this._state === "errored") { writer._readyPromise = Promise.reject(this._error); writer._readyPromise.catch(() => {}); writer._readySettled = true; return; } const desired = this._desiredSize(); if (this._state === "closed" || this._state === "closing" || desired > 0) { if (!writer._readySettled) { writer._readySettled = true; writer._readyResolve(); writer._readyResolve = null; } return; } if (desired <= 0 && writer._readySettled) { writer._readySettled = false; writer._readyPromise = new Promise(resolve => { writer._readyResolve = resolve; }); writer._readyPromise.catch(() => {}); } } _chunkSize(chunk) { if (typeof chunk === "string") return Math.min(chunk.length * 2, 524289); if (chunk instanceof ArrayBuffer) return chunk.byteLength; if (ArrayBuffer.isView(chunk)) return chunk.byteLength; if (chunk instanceof Blob) return chunk.size; return 0; } _write(chunk) { if (this._state !== "writable") return Promise.reject(this._error ?? new TypeError("WritableStream is not writable")); const bytes = this._chunkSize(chunk); if (this._queue.length + (this._writing ? 1 : 0) >= 1024 || this._queueBytes + bytes > 524288) { const error = new RangeError("WritableStream is limited to 512 KiB and 1,024 queued writes"); this._errorStream(error); this._callAbort(error); return Promise.reject(error); } this._queueBytes += bytes; const promise = new Promise((resolve, reject) => this._queue.push({ chunk, bytes, resolve, reject })); this._updateReady(); this._drain(); return promise; } _drain() { if (!this._started || this._writing || (this._state !== "writable" && this._state !== "closing")) return; if (!this._queue.length) { this._maybeClose(); return; } const item = this._queue.shift(); this._writing = true; this._currentWrite = item; this._updateReady(); let result; try { result = typeof this._sink.write === "function" ? this._sink.write(item.chunk, this._controller) : undefined; } catch (error) { this._finishWrite(item, error); return; } Promise.resolve(result).then(() => this._finishWrite(item, null), error => this._finishWrite(item, error)); } _finishWrite(item, error) { if (this._currentWrite !== item) return; this._currentWrite = null; this._writing = false; this._queueBytes = Math.max(0, this._queueBytes - item.bytes); if (error) { item.reject(error); this._errorStream(error); this._callAbort(error); return; } item.resolve(); this._updateReady(); this._drain(); this._maybeClose(); } _maybeClose() { if (this._state !== "closing" || this._writing || this._queue.length || this._closingStarted) return; this._closingStarted = true; let result; try { result = typeof this._sink.close === "function" ? this._sink.close() : undefined; } catch (error) { this._finishClose(error); return; } Promise.resolve(result).then(() => this._finishClose(null), error => this._finishClose(error)); } _finishClose(error) { if (this._state !== "closing") return; if (error) { this._errorStream(error); if (this._closeReject) this._closeReject(error); return; } this._state = "closed"; this._closedResolve(); this._updateReady(); if (this._closeResolve) this._closeResolve(); } _close() { if (this._state === "closing") return this._closePromise; if (this._state !== "writable") return Promise.reject(this._error ?? new TypeError("WritableStream cannot be closed")); this._state = "closing"; this._closePromise = new Promise((resolve, reject) => { this._closeResolve = resolve; this._closeReject = reject; }); this._updateReady(); this._drain(); this._maybeClose(); return this._closePromise; } _callAbort(reason) { try { Promise.resolve(typeof this._sink.abort === "function" ? this._sink.abort(reason) : undefined).catch(() => {}); } catch (_) {} } _errorStream(reason) { if (this._state === "closed" || this._state === "errored") return; this._state = "errored"; this._error = reason; this._controller._abortController.abort(reason); if (this._currentWrite) { const current = this._currentWrite; this._currentWrite = null; this._writing = false; this._queueBytes = Math.max(0, this._queueBytes - current.bytes); current.reject(reason); } while (this._queue.length) this._queue.shift().reject(reason); this._queueBytes = 0; this._closedReject(reason); if (this._closeReject) this._closeReject(reason); this._updateReady(); } _abort(reason) { if (this._state === "closed") return Promise.resolve(); if (this._state === "errored") return Promise.reject(this._error); this._errorStream(reason); try { return Promise.resolve(typeof this._sink.abort === "function" ? this._sink.abort(reason) : undefined); } catch (error) { return Promise.reject(error); } } }',
  '  const transformToken = Object.freeze({}); class TransformStreamDefaultController { constructor(token, readable) { if (token !== transformToken) throw new TypeError("Illegal constructor"); this._readable = readable; this._writable = null; this._terminated = false; } get desiredSize() { const stream = this._readable._stream; return stream._state === "readable" ? 1 - stream._queue.length : null; } enqueue(chunk) { const stream = this._readable._stream; if (stream._state !== "readable" || this._terminated) throw new TypeError("TransformStream is not readable"); const sizeOf = value => { if (typeof value === "string") return Math.min(value.length * 2, 524289); if (value instanceof ArrayBuffer) return value.byteLength; if (ArrayBuffer.isView(value)) return value.byteLength; if (value instanceof Blob) return value.size; return 0; }; if (!stream._pendingReads.length) { if (stream._queue.length >= 1024) { const error = new RangeError("TransformStream is limited to 1,024 queued chunks"); this.error(error); throw error; } let size = sizeOf(chunk); for (const value of stream._queue) { size += sizeOf(value); if (size > 524288) { const error = new RangeError("TransformStream is limited to 512 KiB buffered data"); this.error(error); throw error; } } if (size > 524288) { const error = new RangeError("TransformStream is limited to 512 KiB buffered data"); this.error(error); throw error; } } this._readable.enqueue(chunk); } error(reason) { if (this._readable._stream._state === "readable") this._readable.error(reason); this._writable?._errorStream(reason); } terminate() { if (this._terminated) return; this._terminated = true; if (this._readable._stream._state === "readable") this._readable.close(); this._writable?._errorStream(new TypeError("TransformStream was terminated")); } } class TransformStream { constructor(transformer = {}, writableStrategy = {}, readableStrategy = {}) { if (transformer == null || typeof transformer !== "object") throw new TypeError("TransformStream transformer must be an object"); let readableController; this.readable = new ReadableStream({ start(controller) { readableController = controller; } }, readableStrategy); const transformController = new TransformStreamDefaultController(transformToken, readableController); const fail = error => { transformController.error(error); throw error; }; this.writable = new WritableStream({ start() { let result; try { result = typeof transformer.start === "function" ? transformer.start(transformController) : undefined; } catch (error) { return fail(error); } return Promise.resolve(result).catch(fail); }, write(chunk) { let result; try { result = typeof transformer.transform === "function" ? transformer.transform(chunk, transformController) : transformController.enqueue(chunk); } catch (error) { return fail(error); } return Promise.resolve(result).catch(fail); }, close() { let result; try { result = typeof transformer.flush === "function" ? transformer.flush(transformController) : undefined; } catch (error) { return fail(error); } return Promise.resolve(result).then(() => { if (!transformController._terminated && readableController._stream._state === "readable") readableController.close(); }, fail); }, abort(reason) { transformController.error(reason); } }, writableStrategy); transformController._writable = this.writable; } get [Symbol.toStringTag]() { return "TransformStream"; } } Object.defineProperty(TransformStreamDefaultController.prototype, Symbol.toStringTag, { value: "TransformStreamDefaultController" }); globalThis.TransformStream = TransformStream; globalThis.TransformStreamDefaultController = TransformStreamDefaultController;',
  '  const textEncoderStreamState = new WeakMap(); class TextEncoderStream { constructor() { const encoder = new TextEncoder(), stream = new TransformStream({ transform(chunk, controller) { controller.enqueue(encoder.encode(chunk)); } }); textEncoderStreamState.set(this, stream); } get encoding() { return "utf-8"; } get readable() { const stream = textEncoderStreamState.get(this); if (!stream) throw new TypeError("Illegal TextEncoderStream receiver"); return stream.readable; } get writable() { const stream = textEncoderStreamState.get(this); if (!stream) throw new TypeError("Illegal TextEncoderStream receiver"); return stream.writable; } get [Symbol.toStringTag]() { return "TextEncoderStream"; } } Object.defineProperty(TextEncoderStream.prototype, Symbol.toStringTag, { value: "TextEncoderStream" }); globalThis.TextEncoderStream = TextEncoderStream;',
  '  const textDecoderStreamState = new WeakMap(); class TextDecoderStream { constructor(label = "utf-8", options = {}) { const decoder = new TextDecoder(label, options), stream = new TransformStream({ transform(chunk, controller) { const text = decoder.decode(chunk, { stream: true }); if (text) controller.enqueue(text); }, flush(controller) { const text = decoder.decode(); if (text) controller.enqueue(text); } }); textDecoderStreamState.set(this, { decoder, stream }); } get encoding() { const state = textDecoderStreamState.get(this); if (!state) throw new TypeError("Illegal TextDecoderStream receiver"); return state.decoder.encoding; } get fatal() { const state = textDecoderStreamState.get(this); if (!state) throw new TypeError("Illegal TextDecoderStream receiver"); return state.decoder.fatal; } get ignoreBOM() { const state = textDecoderStreamState.get(this); if (!state) throw new TypeError("Illegal TextDecoderStream receiver"); return state.decoder.ignoreBOM; } get readable() { const state = textDecoderStreamState.get(this); if (!state) throw new TypeError("Illegal TextDecoderStream receiver"); return state.stream.readable; } get writable() { const state = textDecoderStreamState.get(this); if (!state) throw new TypeError("Illegal TextDecoderStream receiver"); return state.stream.writable; } get [Symbol.toStringTag]() { return "TextDecoderStream"; } } Object.defineProperty(TextDecoderStream.prototype, Symbol.toStringTag, { value: "TextDecoderStream" }); globalThis.TextDecoderStream = TextDecoderStream;',

  'Object.defineProperty(WritableStreamDefaultController.prototype, Symbol.toStringTag, { value: "WritableStreamDefaultController" }); globalThis.WritableStream = WritableStream; globalThis.WritableStreamDefaultController = WritableStreamDefaultController; globalThis.WritableStreamDefaultWriter = WritableStreamDefaultWriter;',
  '  Object.defineProperty(ReadableStreamDefaultController.prototype, Symbol.toStringTag, { value: "ReadableStreamDefaultController" }); Object.defineProperty(ReadableStreamDefaultReader.prototype, Symbol.toStringTag, { value: "ReadableStreamDefaultReader" }); globalThis.ReadableStream = ReadableStream; globalThis.ReadableStreamDefaultReader = ReadableStreamDefaultReader; globalThis.ReadableStreamDefaultController = ReadableStreamDefaultController;',
  '  const bytesFromBodyPart = (part, limit = 524288) => { if (part == null) return new Uint8Array(0); if (typeof part === "string") return encodeUtf8Limited(part, limit); if (part instanceof Blob) { const bytes = blobBytes.get(part); if (bytes.length > limit) throw new TypeError("Android binary body exceeds the 512 KiB limit"); return bytes; } if (part instanceof ArrayBuffer) { if (part.byteLength > limit) throw new TypeError("Android binary body exceeds the 512 KiB limit"); return new Uint8Array(part.slice(0)); } if (ArrayBuffer.isView(part)) { if (part.byteLength > limit) throw new TypeError("Android binary body exceeds the 512 KiB limit"); return new Uint8Array(part.buffer, part.byteOffset, part.byteLength).slice(); } return encodeUtf8Limited(String(part), limit); };',
  '  const byteBodyStream = bytes => { let offset = 0; return new ReadableStream({ pull(controller) { if (offset >= bytes.length) { controller.close(); return; } const end = Math.min(offset + 65536, bytes.length); controller.enqueue(bytes.slice(offset, end)); offset = end; if (offset >= bytes.length) controller.close(); } }); };',
  '  class Blob {',
  '    constructor(parts = [], options = {}) { const chunks = []; let length = 0; for (const part of parts) { const chunk = bytesFromBodyPart(part, 524288 - length); chunks.push(chunk); length += chunk.length; } const bytes = new Uint8Array(length); let offset = 0; for (const part of chunks) { bytes.set(part, offset); offset += part.length; } blobBytes.set(this, bytes); let type = String(options.type ?? "").toLowerCase(); if (/[^\\x20-\\x7E]/.test(type)) type = ""; Object.defineProperties(this, { size: { value: length, enumerable: true }, type: { value: type, enumerable: true } }); }',
  '    arrayBuffer() { return Promise.resolve(blobBytes.get(this).slice().buffer); } bytes() { return Promise.resolve(blobBytes.get(this).slice()); } text() { return Promise.resolve(decodeUtf8(blobBytes.get(this))); } stream() { return byteBodyStream(blobBytes.get(this)); }',
  '    slice(start = 0, end = this.size, contentType = "") { const relative = (value, fallback) => { const number = Number(value); if (Number.isNaN(number)) return fallback; const integer = Math.trunc(number); return integer < 0 ? Math.max(this.size + integer, 0) : Math.min(integer, this.size); }; const first = relative(start, 0), last = Math.max(first, relative(end, this.size)); return new Blob([blobBytes.get(this).slice(first, last)], { type: contentType }); }',
  '    get [Symbol.toStringTag]() { return "Blob"; }',
  '  }',
  '  globalThis.Blob = Blob;',
  '  const toUSVString = value => { const source = String(value); let output = ""; for (let index = 0; index < source.length; index++) { const code = source.charCodeAt(index); if (code >= 0xD800 && code <= 0xDBFF) { const next = source.charCodeAt(index + 1); if (next >= 0xDC00 && next <= 0xDFFF) { output += source[index] + source[++index]; continue; } output += "\\uFFFD"; } else if (code >= 0xDC00 && code <= 0xDFFF) output += "\\uFFFD"; else output += source[index]; } return output; };',
  '  class File extends Blob { constructor(parts = [], name = "", options = {}) { super(parts, options); const modified = options?.lastModified === undefined ? Date.now() : Number(options.lastModified); fileMetadata.set(this, { name: toUSVString(name), lastModified: Number.isFinite(modified) ? Math.trunc(modified) : 0 }); } get name() { return fileMetadata.get(this).name; } get lastModified() { return fileMetadata.get(this).lastModified; } get [Symbol.toStringTag]() { return "File"; } } globalThis.File = File;',
  '  const fileReaderDecoder = label => { try { return new TextDecoder(label || "utf-8"); } catch (error) { if (error?.name !== "RangeError") throw error; return new TextDecoder("utf-8"); } };',
  '  class FileReader extends EventTarget {',
  '    constructor() { super(); this._readyState = FileReader.EMPTY; this._result = null; this._error = null; this._generation = 0; this._timerId = null; for (const type of ["loadstart", "progress", "load", "abort", "error", "loadend"]) this["on" + type] = null; }',
  '    get readyState() { return this._readyState; } get result() { return this._result; } get error() { return this._error; }',
  '    _emit(type, loaded, total) { this.dispatchEvent(new ProgressEvent(type, { lengthComputable: true, loaded, total })); }',
  '    _read(blob, kind, encoding = "utf-8") { if (this._readyState === FileReader.LOADING) throw new DOMException("A read is already in progress", "InvalidStateError"); if (!(blob instanceof Blob)) throw new TypeError("FileReader expects a Blob"); const decoder = kind === "text" ? fileReaderDecoder(encoding) : null; const generation = ++this._generation; this._readyState = FileReader.LOADING; this._result = null; this._error = null; this._emit("loadstart", 0, blob.size); if (this._readyState !== FileReader.LOADING || generation !== this._generation) return; this._timerId = setTimeout(() => { this._timerId = null; if (generation !== this._generation || this._readyState !== FileReader.LOADING) return; const bytes = blobBytes.get(blob); try { if (kind === "text") this._result = decoder.decode(bytes); else if (kind === "arrayBuffer") this._result = bytes.slice().buffer; else if (kind === "binaryString") { let value = ""; for (let start = 0; start < bytes.length; start += 8192) value += String.fromCharCode(...bytes.subarray(start, start + 8192)); this._result = value; } else this._result = "data:" + (blob.type || "application/octet-stream") + ";base64," + encodeBase64(bytes); this._readyState = FileReader.DONE; this._emit("progress", bytes.length, bytes.length); if (generation !== this._generation) return; this._emit("load", bytes.length, bytes.length); if (generation !== this._generation) return; this._emit("loadend", bytes.length, bytes.length); } catch (_) { if (generation !== this._generation) return; this._result = null; this._error = new DOMException("The Blob could not be read", "NotReadableError"); this._readyState = FileReader.DONE; this._emit("error", 0, blob.size); if (generation === this._generation) this._emit("loadend", 0, blob.size); } }, 0); }',
  '    readAsArrayBuffer(blob) { this._read(blob, "arrayBuffer"); } readAsBinaryString(blob) { this._read(blob, "binaryString"); } readAsDataURL(blob) { this._read(blob, "dataURL"); } readAsText(blob, encoding = "utf-8") { this._read(blob, "text", encoding); }',
  '    abort() { if (this._readyState === FileReader.LOADING) { this._generation++; if (this._timerId !== null) clearTimeout(this._timerId); this._timerId = null; this._result = null; this._error = null; this._readyState = FileReader.DONE; this._emit("abort", 0, 0); this._emit("loadend", 0, 0); } else if (this._readyState === FileReader.DONE) { this._generation++; this._result = null; this._error = null; this._readyState = FileReader.EMPTY; } }',
  '  }',
  '  for (const [name, value] of Object.entries({ EMPTY: 0, LOADING: 1, DONE: 2 })) { Object.defineProperty(FileReader, name, { value }); Object.defineProperty(FileReader.prototype, name, { value }); } Object.defineProperty(FileReader.prototype, Symbol.toStringTag, { value: "FileReader" }); globalThis.FileReader = FileReader;',
  '  class DOMParser { parseFromString(source, mimeType) { const type = String(mimeType).trim().toLowerCase(); if (type !== "text/html") throw new TypeError("Android Aurora DOMParser supports text/html only"); const html = String(source); if (html.length > 262144) throw new RangeError("Android DOMParser input is limited to 256 Ki UTF-16 code units"); const id = rpc({ op: "html.parse.begin", length: html.length }); try { for (let offset = 0; offset < html.length;) { let end = Math.min(offset + 4096, html.length), chunk = html.slice(offset, end); while (end > offset + 1 && JSON.stringify({ op: "html.parse.chunk", id, chunk }).length > 10240) { end = offset + Math.max(1, Math.floor((end - offset) / 2)); chunk = html.slice(offset, end); } rpc({ op: "html.parse.chunk", id, chunk }); offset = end; } return rpc({ op: "html.parse.finish", id }); } catch (error) { try { rpc({ op: "html.parse.release", id }); } catch (_) {} throw error; } } } Object.defineProperty(DOMParser.prototype, Symbol.toStringTag, { value: "DOMParser" }); globalThis.DOMParser = DOMParser;',
  '  class Headers {',
  '    constructor(init) { this._map = new Map(); if (init instanceof Headers) init.forEach((value, name) => this.append(name, value)); else if (Array.isArray(init)) { for (const pair of init) if (pair && pair.length >= 2) this.append(pair[0], pair[1]); } else if (init && typeof init === "object") for (const name of Object.keys(init)) this.append(name, init[name]); }',
  '    append(name, value) { const key = String(name).toLowerCase(); const text = String(value).trim(); this._map.set(key, this._map.has(key) ? this._map.get(key) + ", " + text : text); }',
  '    set(name, value) { this._map.set(String(name).toLowerCase(), String(value).trim()); } get(name) { return this._map.get(String(name).toLowerCase()) ?? null; } has(name) { return this._map.has(String(name).toLowerCase()); } delete(name) { this._map.delete(String(name).toLowerCase()); }',
  '    forEach(callback, thisArg) { for (const [name, value] of this._map) callback.call(thisArg, value, name, this); } entries() { return this._map.entries(); } keys() { return this._map.keys(); } values() { return this._map.values(); } [Symbol.iterator]() { return this.entries(); }',
  '  }',
  '  function parseBodyFormData(bytes, contentType) {',
  '    const headerParams = value => { const fields = []; let field = "", quoted = false, escaped = false; for (const character of String(value)) { if (escaped) { field += character; escaped = false; continue; } if (quoted && character.charCodeAt(0) === 92) { escaped = true; continue; } if (character.charCodeAt(0) === 34) quoted = !quoted; if (character === ";" && !quoted) { fields.push(field); field = ""; } else field += character; } fields.push(field); const params = Object.create(null); for (const part of fields.slice(1)) { const split = part.indexOf("="); if (split < 0) continue; const name = part.slice(0, split).trim().toLowerCase(); let item = part.slice(split + 1).trim(); if (item.charCodeAt(0) === 34 && item.charCodeAt(item.length - 1) === 34) item = item.slice(1, -1); params[name] = item; } return { mediaType: (fields[0] ?? "").trim().toLowerCase(), params }; };',
  '    const content = headerParams(contentType ?? ""); const form = new FormData();',
  '    if (content.mediaType === "application/x-www-form-urlencoded") { const text = decodeUtf8(bytes); for (const [name, value] of new URLSearchParams(text)) form.append(name, value); return form; }',
  '    if (content.mediaType !== "multipart/form-data") throw new TypeError("Request or Response body is not form data");',
  '    const boundary = content.params.boundary; if (!boundary || boundary.length > 70 || /[\\r\\n]/.test(boundary)) throw new TypeError("Multipart form data has an invalid boundary");',
  '    let source = ""; for (let offset = 0; offset < bytes.length; offset += 8192) source += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 8192, bytes.length)));',
  '    const delimiter = "--" + boundary, separator = "\\r\\n" + delimiter; let cursor = source.indexOf(delimiter); if (cursor < 0) throw new TypeError("Multipart form data is missing its boundary"); cursor += delimiter.length; let count = 0;',
  '    while (true) { if (source.slice(cursor, cursor + 2) === "--") break; if (source.slice(cursor, cursor + 2) !== "\\r\\n") throw new TypeError("Multipart form data has a malformed boundary"); cursor += 2; const headerEnd = source.indexOf("\\r\\n\\r\\n", cursor); if (headerEnd < 0 || headerEnd - cursor > 16384) throw new TypeError("Multipart form data headers are invalid or too large"); const headers = Object.create(null); for (const line of source.slice(cursor, headerEnd).split("\\r\\n")) { const colon = line.indexOf(":"); if (colon > 0) headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim(); } cursor = headerEnd + 4; const end = source.indexOf(separator, cursor); if (end < 0) throw new TypeError("Multipart form data is missing its closing boundary");',
  '      const disposition = headerParams(headers["content-disposition"] ?? ""); const name = disposition.params.name; if (disposition.mediaType === "form-data" && name !== undefined) { if (++count > 1024) throw new RangeError("Android FormData is limited to 1,024 entries"); const decodeParameter = value => { try { return decodeURIComponent(value); } catch { return value; } }; const fieldBytes = bytes.slice(cursor, end); if (disposition.params.filename !== undefined) { const type = headers["content-type"] || "application/octet-stream"; form.append(decodeParameter(name), new File([fieldBytes], decodeParameter(disposition.params.filename), { type })); } else { const fieldType = headerParams(headers["content-type"] ?? "text/plain"); let value; try { value = new TextDecoder(fieldType.params.charset || "utf-8").decode(fieldBytes); } catch { value = decodeUtf8(fieldBytes); } form.append(decodeParameter(name), value); } }',
  '      cursor = end + separator.length; if (source.slice(cursor, cursor + 2) === "--") break; if (source.slice(cursor, cursor + 2) !== "\\r\\n") throw new TypeError("Multipart form data has a malformed part separator");',
  '    } return form;',
  '  }',
  '  class Request {',
  '    constructor(input, init = {}) { const source = input instanceof Request ? input : null; if (source && (source.bodyUsed || source._bodyStream?.locked)) throw new TypeError("Request body has already been consumed"); this.url = source ? source.url : new URL(String(input), location.href).href; this.method = String(init.method ?? source?.method ?? "GET").toUpperCase(); this.headers = new Headers(init.headers ?? source?.headers); let body = init.body !== undefined ? init.body : source ? source._bodyBytes == null ? null : source._bodyBytes.slice() : null; let bodyType = ""; if (body instanceof FormData) { const encoded = encodeFormData(body); body = encoded.bytes; bodyType = "multipart/form-data; boundary=" + encoded.boundary; } else if (body instanceof URLSearchParams) { body = body.toString(); bodyType = "application/x-www-form-urlencoded;charset=UTF-8"; } else if (typeof body === "string") bodyType = "text/plain;charset=UTF-8"; else if (body instanceof Blob) bodyType = body.type; if (body instanceof ReadableStream) throw new TypeError("Streaming request bodies are not supported by Android Aurora"); this._bodyBytes = body == null ? null : bytesFromBodyPart(body); if (this._bodyBytes && this._bodyBytes.length > 524288) throw new TypeError("Android page fetch request body exceeds the 512 KiB limit"); this._bodyUsed = false; this._bodyStream = this._bodyBytes === null ? null : byteBodyStream(this._bodyBytes); this.mode = init.mode ?? source?.mode ?? "cors"; this.credentials = init.credentials ?? source?.credentials ?? "same-origin"; this.redirect = init.redirect ?? source?.redirect ?? "follow"; this.cache = init.cache ?? source?.cache ?? "default"; this.signal = init.signal ?? source?.signal ?? null; if (!["GET", "HEAD", "POST", "PUT", "DELETE", "OPTIONS"].includes(this.method)) throw new TypeError("Unsupported Android Aurora fetch method"); if ((this.method === "GET" || this.method === "HEAD") && body != null) throw new TypeError("GET and HEAD requests cannot have a body"); if (body != null && bodyType && !this.headers.has("content-type")) this.headers.set("content-type", bodyType); if (!["cors", "no-cors", "same-origin"].includes(this.mode)) throw new TypeError("Unsupported fetch mode"); if (!["follow", "manual"].includes(this.redirect)) throw new TypeError("Unsupported Android Aurora fetch redirect mode"); if (this.credentials === "include") throw new TypeError("Credentialed fetch is disabled in Android Aurora"); }',
  '    get body() { return this._bodyStream; } get bodyUsed() { return this._bodyUsed || !!(this._bodyStream && this._bodyStream._disturbed); } _consumeBytes() { if (this.bodyUsed || (this._bodyStream && this._bodyStream.locked)) return null; this._bodyUsed = true; return this._bodyBytes ?? new Uint8Array(0); } text() { const bytes = this._consumeBytes(); return bytes === null ? Promise.reject(new TypeError("Request body has already been consumed")) : Promise.resolve(decodeUtf8(bytes)); } json() { return this.text().then(text => JSON.parse(text)); } arrayBuffer() { const bytes = this._consumeBytes(); return bytes === null ? Promise.reject(new TypeError("Request body has already been consumed")) : Promise.resolve(bytes.slice().buffer); } bytes() { const bytes = this._consumeBytes(); return bytes === null ? Promise.reject(new TypeError("Request body has already been consumed")) : Promise.resolve(bytes.slice()); } blob() { const bytes = this._consumeBytes(); return bytes === null ? Promise.reject(new TypeError("Request body has already been consumed")) : Promise.resolve(new Blob([bytes], { type: this.headers.get("content-type") ?? "" })); } formData() { const bytes = this._consumeBytes(); if (bytes === null) return Promise.reject(new TypeError("Request body has already been consumed")); try { return Promise.resolve(parseBodyFormData(bytes, this.headers.get("content-type"))); } catch (error) { return Promise.reject(error); } }',
  '    clone() { if (this.bodyUsed || this._bodyStream?.locked) throw new TypeError("Request body has already been consumed"); return new Request(this); }',
  '  }',
  '  class Response {',
  '    constructor(body = null, init = {}) { const bytes = bytesFromBodyPart(body); responseBytes.set(this, bytes); this._bodyUsed = false; this._bodyStream = body == null ? null : byteBodyStream(bytes); this.status = init.status ?? 200; this.statusText = init.statusText ?? ""; this.headers = new Headers(init.headers); this.url = init.url ?? ""; this.redirected = !!init.redirected; this.type = init.type ?? "basic"; this.ok = this.status >= 200 && this.status < 300; }',
  '    get body() { return this._bodyStream; } get bodyUsed() { return this._bodyUsed || !!(this._bodyStream && this._bodyStream._disturbed); } _consumeBytes() { if (this.bodyUsed || (this._bodyStream && this._bodyStream.locked)) return null; this._bodyUsed = true; return responseBytes.get(this); }',
  '    text() { const bytes = this._consumeBytes(); return bytes === null ? Promise.reject(new TypeError("Response body has already been consumed")) : Promise.resolve(decodeUtf8(bytes)); } json() { return this.text().then(text => JSON.parse(text)); }',
  '    arrayBuffer() { const bytes = this._consumeBytes(); return bytes === null ? Promise.reject(new TypeError("Response body has already been consumed")) : Promise.resolve(bytes.slice().buffer); }',
  '    bytes() { const bytes = this._consumeBytes(); return bytes === null ? Promise.reject(new TypeError("Response body has already been consumed")) : Promise.resolve(bytes.slice()); }',
  '    blob() { const bytes = this._consumeBytes(); return bytes === null ? Promise.reject(new TypeError("Response body has already been consumed")) : Promise.resolve(new Blob([bytes], { type: this.headers.get("content-type") ?? "" })); }',
  '    formData() { const bytes = this._consumeBytes(); if (bytes === null) return Promise.reject(new TypeError("Response body has already been consumed")); try { return Promise.resolve(parseBodyFormData(bytes, this.headers.get("content-type"))); } catch (error) { return Promise.reject(error); } }',
  '    clone() { if (this.bodyUsed || this._bodyStream?.locked) throw new TypeError("Response body has already been consumed"); return new Response(this._bodyStream ? responseBytes.get(this) : null, { status: this.status, statusText: this.statusText, headers: this.headers, url: this.url, redirected: this.redirected, type: this.type }); }',
  '    static error() { return new Response(null, { status: 0, type: "error" }); } static redirect(url, status = 302) { return new Response(null, { status, headers: { location: new URL(url, location.href).href }, type: "default" }); } static json(data, init = {}) { const headers = new Headers(init.headers); if (!headers.has("content-type")) headers.set("content-type", "application/json"); return new Response(JSON.stringify(data), { ...init, headers }); }',
  '  }',
  '  globalThis.Headers = Headers; globalThis.Request = Request; globalThis.Response = Response;',
  '  class DOMException extends Error { constructor(message = "", name = "Error") { super(String(message)); this.name = String(name); } } globalThis.DOMException = DOMException;',
  '  const abortSignalToken = Object.freeze({}), abortSignalStates = new WeakMap();',
  '  class AbortSignal extends EventTarget {',
  '    constructor(token) { super(); if (token !== abortSignalToken) throw new TypeError("Illegal constructor"); abortSignalStates.set(this, { aborted: false, reason: undefined }); this.onabort = null; }',
  '    get aborted() { return abortSignalStates.get(this).aborted; } get reason() { return abortSignalStates.get(this).reason; }',
  '    throwIfAborted() { if (this.aborted) throw this.reason; }',
  '    _abort(reason) { const state = abortSignalStates.get(this); if (state.aborted) return; state.aborted = true; state.reason = reason === undefined ? new DOMException("The operation was aborted", "AbortError") : reason; this.dispatchEvent(new Event("abort")); }',
  '    static abort(reason) { const signal = new AbortSignal(abortSignalToken); signal._abort(reason); return signal; }',
  '    static timeout(milliseconds) { const delay = Number(milliseconds); if (!Number.isFinite(delay) || delay < 0 || delay > 2147483647) throw new RangeError("AbortSignal timeout is outside the supported range"); const signal = new AbortSignal(abortSignalToken); setTimeout(() => signal._abort(new DOMException("The operation timed out", "TimeoutError")), Math.trunc(delay)); return signal; }',
  '    static any(signals) { const sources = Array.from(signals); for (const signal of sources) if (!(signal instanceof AbortSignal)) throw new TypeError("AbortSignal.any expects AbortSignal values"); const combined = new AbortSignal(abortSignalToken); for (const signal of sources) if (signal.aborted) { combined._abort(signal.reason); return combined; } const cleanup = []; for (const signal of sources) { const listener = () => { combined._abort(signal.reason); for (const remove of cleanup) remove(); }; signal.addEventListener("abort", listener, { once: true }); cleanup.push(() => signal.removeEventListener("abort", listener)); } return combined; }',
  '    get [Symbol.toStringTag]() { return "AbortSignal"; }',
  '  }',
  '  class AbortController { constructor() { Object.defineProperty(this, "signal", { value: new AbortSignal(abortSignalToken), enumerable: true }); } abort(reason) { this.signal._abort(reason); } get [Symbol.toStringTag]() { return "AbortController"; } } globalThis.AbortSignal = AbortSignal; globalThis.AbortController = AbortController;',
  '  let queuedBeaconBytes = 0, pendingBeaconCount = 0;',
  '  globalThis.fetch = (input, init = {}) => { const sourceRequest = input instanceof Request ? input : null; let request; try { request = new Request(input, init); if (sourceRequest && sourceRequest._bodyBytes !== null) sourceRequest._bodyUsed = true; request.signal?.throwIfAborted(); } catch (error) { return Promise.reject(error); } if (request.url.startsWith("blob:")) { const localBlob = objectUrlRegistry.get(request.url); if (!localBlob) return Promise.reject(new TypeError("Failed to fetch")); if (request.method !== "GET" && request.method !== "HEAD") return Promise.reject(new TypeError("Blob URLs only support GET and HEAD")); const headers = new Headers({ "content-length": String(localBlob.size) }); if (localBlob.type) headers.set("content-type", localBlob.type); return Promise.resolve(new Response(request.method === "HEAD" ? null : localBlob, { status: 200, statusText: "OK", headers, url: request.url, type: "basic" })); } return new Promise((resolve, reject) => { let id; let settled = false; let attempts = 0; const requestBody = request._bodyBytes; const abort = () => { if (settled) return; settled = true; if (id !== undefined) { try { rpc({ op: "fetch.release", id }); } catch {} } reject(request.signal.reason ?? new DOMException("The operation was aborted", "AbortError")); }; try { id = rpc({ op: "fetch.start", url: request.url, method: request.method, mode: request.mode, redirect: request.redirect, headers: Object.fromEntries(request.headers), hasBody: requestBody !== null, bodyLength: requestBody === null ? 0 : requestBody.length, origin: location.origin }); if (requestBody !== null) { const bodyBase64 = encodeBase64(requestBody); for (let offset = 0; offset < bodyBase64.length; offset += 1500) rpc({ op: "fetch.write", id, offset, chunk: bodyBase64.slice(offset, offset + 1500) }); rpc({ op: "fetch.commit", id }); } } catch (error) { if (id !== undefined) { try { rpc({ op: "fetch.release", id }); } catch {} } reject(error); return; } request.signal?.addEventListener("abort", abort, { once: true }); const poll = () => { if (settled) return; try { request.signal?.throwIfAborted(); const result = rpc({ op: "fetch.poll", id }); if (result === null) { if (++attempts > 1200) throw new Error("Android page fetch timed out"); setTimeout(poll, 25); return; } let encoded = ""; for (let offset = 0; offset < result.encodedLength; offset += 8192) encoded += rpc({ op: "fetch.read", id, offset, length: 8192 }); const bytes = decodeBase64(encoded); if (bytes.length !== result.length) throw new Error("Android page fetch response length did not match its bytes"); settled = true; request.signal?.removeEventListener("abort", abort); rpc({ op: "fetch.release", id }); resolve(new Response(bytes, { status: result.status, statusText: result.statusText, headers: result.headers, url: result.url, redirected: result.redirected, type: result.type })); } catch (error) { if (!settled) { settled = true; request.signal?.removeEventListener("abort", abort); try { rpc({ op: "fetch.release", id }); } catch {} reject(error); } } }; setTimeout(poll, 25); }); };',
  '  class XMLHttpRequest {',
  '    constructor() { this.readyState = 0; this.status = 0; this.statusText = ""; this.responseURL = ""; this._responseType = ""; this.response = null; this._responseText = ""; this.timeout = 0; this.withCredentials = false; this.onreadystatechange = null; this.onloadstart = null; this.onprogress = null; this.onload = null; this.onerror = null; this.onabort = null; this.ontimeout = null; this.onloadend = null; this._url = ""; this._method = "GET"; this._headers = new Map(); this._responseHeaders = new Headers(); this._listeners = new Map(); this._generation = 0; this._sendFlag = false; this._timeoutId = 0; this._controller = null; this.upload = { addEventListener() {}, removeEventListener() {} }; }',
  '    get responseType() { return this._responseType; } set responseType(value) { const type = String(value); if (!["", "text", "json", "arraybuffer", "blob"].includes(type)) throw new DOMException("Unsupported Android XMLHttpRequest responseType", "NotSupportedError"); if (this.readyState <= 1) this._responseType = type; }',
  '    get responseText() { if (this._responseType !== "" && this._responseType !== "text") throw new DOMException("responseText is unavailable for this responseType", "InvalidStateError"); return this._responseText; } set responseText(value) { this._responseText = String(value ?? ""); }',
  '    addEventListener(type, callback) { if (typeof callback !== "function") return; const name = String(type).toLowerCase(); const list = this._listeners.get(name) || []; if (!list.includes(callback)) list.push(callback); this._listeners.set(name, list); } removeEventListener(type, callback) { const name = String(type).toLowerCase(); this._listeners.set(name, (this._listeners.get(name) || []).filter(item => item !== callback)); }',
  '    _fire(type, extra = {}) { const event = Object.assign({ type, target: this, currentTarget: this, loaded: 0, total: 0, lengthComputable: false, preventDefault() {}, stopPropagation() {} }, extra); const handler = this["on" + type]; if (typeof handler === "function") handler.call(this, event); for (const callback of [...(this._listeners.get(type) || [])]) callback.call(this, event); } _state(value) { this.readyState = value; this._fire("readystatechange"); }',
  '    open(method, url, async = true) { if (this._sendFlag) throw new Error("Cannot open while a request is active"); if (async === false) throw new Error("Synchronous XMLHttpRequest is not supported"); this._method = String(method || "GET").toUpperCase(); if (!["GET", "HEAD", "POST", "PUT", "DELETE", "OPTIONS"].includes(this._method)) throw new TypeError("Unsupported Android Aurora XMLHttpRequest method"); this._url = new URL(String(url), location.href).href; this.status = 0; this.statusText = ""; this.responseURL = ""; this.response = null; this.responseText = ""; this._headers.clear(); this._responseHeaders = new Headers(); this._state(1); }',
  '    setRequestHeader(name, value) { if (this.readyState !== 1 || this._sendFlag) throw new Error("setRequestHeader requires an opened request"); name = String(name).toLowerCase(); value = String(value).trim(); this._headers.set(name, this._headers.has(name) ? this._headers.get(name) + ", " + value : value); } overrideMimeType(_value) { if (this.readyState >= 3) throw new Error("Cannot change MIME type after response data arrives"); }',
  '    getResponseHeader(name) { return this.readyState < 2 ? null : this._responseHeaders.get(name); } getAllResponseHeaders() { return this.readyState < 2 ? "" : [...this._responseHeaders].map(([name, value]) => name + ": " + value + "\\r\\n").join(""); }',
  '    send(body = null) { if (this.readyState !== 1 || this._sendFlag) throw new Error("send requires an opened request"); if ((this._method === "GET" || this._method === "HEAD") && body != null) throw new TypeError("GET and HEAD requests cannot have a body"); this._sendFlag = true; const generation = ++this._generation; this._controller = new AbortController(); this._fire("loadstart"); if (this.timeout > 0) this._timeoutId = setTimeout(() => { if (!this._sendFlag || generation !== this._generation) return; this._generation++; this._controller?.abort(); this._sendFlag = false; this._state(4); this._fire("timeout"); this._fire("loadend"); }, Number(this.timeout)); fetch(this._url, { method: this._method, headers: Object.fromEntries(this._headers), body, signal: this._controller.signal }).then(async response => { if (generation !== this._generation) return; const binary = this.responseType === "arraybuffer", blobResponse = this.responseType === "blob"; const arrayBuffer = binary ? await response.arrayBuffer() : null, blob = blobResponse ? await response.blob() : null; const text = this._method === "HEAD" || binary || blobResponse ? "" : await response.text(); if (generation !== this._generation) return; this.status = response.status; this.statusText = response.statusText; this.responseURL = response.url; this._responseHeaders = response.headers; this._state(2); this.responseText = text; if (binary) this.response = arrayBuffer; else if (blobResponse) this.response = blob; else if (this.responseType === "json") { try { this.response = text === "" ? null : JSON.parse(text); } catch { this.response = null; } } else this.response = text; const loaded = binary ? arrayBuffer.byteLength : blobResponse ? blob.size : text.length; this._state(3); this._fire("progress", { loaded, total: loaded, lengthComputable: true }); this._sendFlag = false; if (this._timeoutId) clearTimeout(this._timeoutId); this._state(4); this._fire("load", { loaded, total: loaded, lengthComputable: true }); this._fire("loadend"); }).catch(() => { if (generation !== this._generation) return; this._sendFlag = false; if (this._timeoutId) clearTimeout(this._timeoutId); this.status = 0; this.response = null; this.responseText = ""; this._state(4); this._fire("error"); this._fire("loadend"); }); }',
  '    abort() { if (this._timeoutId) clearTimeout(this._timeoutId); const active = this._sendFlag; this._generation++; this._controller?.abort(); this._sendFlag = false; this.status = 0; this.response = null; this.responseText = ""; this.responseURL = ""; if (active) { this._state(4); this._fire("abort"); this._fire("loadend"); } this.readyState = 0; }',
  '  }',
  '  XMLHttpRequest.UNSENT = 0; XMLHttpRequest.OPENED = 1; XMLHttpRequest.HEADERS_RECEIVED = 2; XMLHttpRequest.LOADING = 3; XMLHttpRequest.DONE = 4; globalThis.XMLHttpRequest = XMLHttpRequest;',
  '  globalThis.history = Object.freeze({',
  '    get length() { return rpc({ op: "history.get", key: "length" }); },',
  '    get state() { const value = rpc({ op: "history.get", key: "state" }); return value == null ? null : JSON.parse(value); },',
  '    pushState(state, _title, url) { rpc({ op: "history.push", state: JSON.stringify(state === undefined ? null : state), url: url == null ? "" : String(url), replace: false }); },',
  '    replaceState(state, _title, url) { rpc({ op: "history.push", state: JSON.stringify(state === undefined ? null : state), url: url == null ? "" : String(url), replace: true }); },',
  '    back() { rpc({ op: "history.go", delta: -1 }); }, forward() { rpc({ op: "history.go", delta: 1 }); }, go(delta = 0) { rpc({ op: "history.go", delta: Number(delta) || 0 }); }',
  '  });',
  '  function storage(kind) { return Object.freeze({',
  '    get length() { return rpc({ op: "storage.length", kind }); },',
  '    key(index) { return rpc({ op: "storage.key", kind, index: Number(index) }); },',
  '    getItem(key) { return rpc({ op: "storage.get", kind, key: String(key) }); },',
  '    setItem(key, value) { rpc({ op: "storage.set", kind, key: String(key), value: String(value) }); },',
  '    removeItem(key) { rpc({ op: "storage.remove", kind, key: String(key) }); },',
  '    clear() { rpc({ op: "storage.clear", kind }); }',
  '  }); }',
  '  globalThis.localStorage = storage("local");',
  '  globalThis.sessionStorage = storage("session");',
  '  const pageConsole = Object.fromEntries(["log", "info", "warn", "error", "debug"].map(level => [level, (...args) => rpc({ op: "console", level, args: args.map(value => { try { return String(value); } catch { return "[unprintable]"; } }) })]));',
  '  pageConsole.table = (...args) => rpc({ op: "console", level: "log", args: args.map(value => { try { return String(value); } catch { return "[unprintable]"; } }) });',
  '  pageConsole.assert = (condition, ...args) => { if (!condition) rpc({ op: "console", level: "error", args: ["Assertion failed:", ...args.map(value => { try { return String(value); } catch { return "[unprintable]"; } })] }); };',
  '  globalThis.console = Object.freeze(pageConsole);',
  '  const computedStyleNames = ' + JSON.stringify(COMPUTED_STYLE_PROPERTY_NAMES) + ';',
  '  globalThis.getComputedStyle = element => {',
  '    const id = element && element.__auroraNodeId;',
  '    if (!Number.isSafeInteger(id)) throw new TypeError("getComputedStyle requires an Aurora element");',
  '    const camelNames = computedStyleNames.map(name => name.replace(/-([a-z])/g, (_match, letter) => letter.toUpperCase()));',
  '    const ownNames = [...camelNames, "length", "getPropertyValue", "getPropertyPriority", "item"];',
  '    return new Proxy(Object.create(null), {',
  '      get(_target, key) {',
  '        if (key === Symbol.toStringTag) return "CSSStyleDeclaration";',
  '        if (key === "length") return computedStyleNames.length;',
  '        if (key === "item") return index => { const i = Math.trunc(Number(index)); return computedStyleNames[i] ?? ""; };',
  '        if (key === "getPropertyValue") return name => rpc({ op: "computedStyle.get", id, key: String(name) });',
  '        if (key === "getPropertyPriority") return () => "";',
  '        if (key === "then") return undefined;',
  '        if (typeof key === "string" && /^(0|[1-9]\\d*)$/.test(key)) return computedStyleNames[Number(key)] ?? undefined;',
  '        return rpc({ op: "computedStyle.get", id, key: camelToCss(String(key)) });',
  '      },',
  '      ownKeys() { return ownNames; },',
  '      has(_target, key) { return typeof key === "string" && (ownNames.includes(key) || /^(0|[1-9]\\d*)$/.test(key) && Number(key) < computedStyleNames.length); },',
  '      getOwnPropertyDescriptor(_target, key) { return typeof key === "string" && (ownNames.includes(key) || /^(0|[1-9]\\d*)$/.test(key) && Number(key) < computedStyleNames.length) ? { configurable: true, enumerable: true } : undefined; },',
  '      set() { return false; }',
  '    });',
  '  };',
  '  globalThis.matchMedia = query => {',
  '    query = String(query); const id = rpc({ op: "media.create", query });',
  '    const callbacks = new Map(); let onchange = null;',
  '    const list = {',
  '      get media() { return query; }, get matches() { return !!rpc({ op: "media.matches", id }); }, get onchange() { return onchange; },',
  '      set onchange(callback) { if (onchange) removeListener(onchange); onchange = typeof callback === "function" ? callback : null; if (onchange) addListener(onchange); },',
  '      addEventListener(type, callback, options) { if (type === "change") addListener(callback, options); },',
  '      removeEventListener(type, callback) { if (type === "change") removeListener(callback); },',
  '      addListener(callback) { addListener(callback); }, removeListener(callback) { removeListener(callback); }, dispatchEvent() { return true; }',
  '    };',
  '    function addListener(callback, _options) { if (typeof callback !== "function" && !(callback && typeof callback.handleEvent === "function")) return; if ([...callbacks.values()].some(record => record.callback === callback)) return; const listenerId = nextListener++; const record = { id: listenerId, type: "change", callback, capture: false, once: false }; callbacks.set(listenerId, record); listeners.set(listenerId, record); rpc({ op: "media.add", id, listenerId }); }',
  '    function removeListener(callback) { for (const [listenerId, record] of callbacks) if (record.callback === callback) { callbacks.delete(listenerId); listeners.delete(listenerId); rpc({ op: "media.remove", id, listenerId }); } }',
  '    mediaLists.set(id, list); return list;',
  '  };',
  '  globalThis.setTimeout = (callback, delay, ...args) => scheduleTimer(callback, delay, false, args);',
  '  globalThis.setInterval = (callback, delay, ...args) => scheduleTimer(callback, delay, true, args);',
  '  function scheduleTimer(callback, delay, repeat, args) {',
  '    if (typeof callback !== "function") throw new TypeError("Android timers require a function callback");',
  '    const id = rpc({ op: "timer.set", delay: Number(delay) || 0, repeat });',
  '    timers.set(id, { callback, args, repeat }); return id;',
  '  }',
  '  globalThis.clearTimeout = globalThis.clearInterval = id => { timers.delete(Number(id)); rpc({ op: "timer.clear", id: Number(id) }); };',
  '  globalThis.requestAnimationFrame = callback => scheduleAnimationFrame(callback);',
  '  function scheduleAnimationFrame(callback) {',
  '    if (typeof callback !== "function") throw new TypeError("requestAnimationFrame requires a function callback");',
  '    const id = rpc({ op: "frame.set" }); timers.set(id, { callback, args: [], repeat: false, frame: true }); return id;',
  '  }',
  '  globalThis.cancelAnimationFrame = id => { timers.delete(Number(id)); rpc({ op: "frame.clear", id: Number(id) }); };',
  '  const idleDeadlineState = new WeakMap(); class IdleDeadline { constructor() { throw new TypeError("Illegal constructor"); } get didTimeout() { const state = idleDeadlineState.get(this); if (!state) throw new TypeError("Illegal IdleDeadline receiver"); return state.didTimeout; } timeRemaining() { const state = idleDeadlineState.get(this); if (!state) throw new TypeError("Illegal IdleDeadline receiver"); return Math.max(0, state.deadline - performance.now()); } } Object.defineProperty(IdleDeadline.prototype, Symbol.toStringTag, { value: "IdleDeadline" }); globalThis.IdleDeadline = IdleDeadline;',
  '  let nextIdleCallback = 1; const idleCallbacks = new Map();',
  '  globalThis.requestIdleCallback = (callback, options = {}) => { if (typeof callback !== "function") throw new TypeError("requestIdleCallback requires a function callback"); if (options == null) options = {}; if (typeof options !== "object") throw new TypeError("requestIdleCallback options must be an object"); if (idleCallbacks.size >= 64) throw new RangeError("Android pages are limited to 64 pending idle callbacks"); const hasTimeout = options.timeout !== undefined; let timeout = hasTimeout ? Number(options.timeout) : Infinity; if (hasTimeout) { if (!Number.isFinite(timeout) || timeout < 0) timeout = 0; timeout = Math.min(2147483647, Math.trunc(timeout)); } const id = nextIdleCallback++, record = { callback, frameId: 0, timeoutId: 0 }; idleCallbacks.set(id, record); const invoke = didTimeout => { if (idleCallbacks.get(id) !== record) return; idleCallbacks.delete(id); if (record.timeoutId) clearTimeout(record.timeoutId); if (record.frameId) cancelAnimationFrame(record.frameId); const now = performance.now(), deadline = Object.create(IdleDeadline.prototype); idleDeadlineState.set(deadline, { didTimeout: !!didTimeout, deadline: didTimeout ? now : now + 50 }); callback.call(globalThis, deadline); }; record.frameId = requestAnimationFrame(() => invoke(false)); if (timeout !== Infinity) record.timeoutId = setTimeout(() => invoke(true), timeout); return id; };',
  '  globalThis.cancelIdleCallback = id => { const record = idleCallbacks.get(Number(id)); if (!record) return; idleCallbacks.delete(Number(id)); if (record.timeoutId) clearTimeout(record.timeoutId); if (record.frameId) cancelAnimationFrame(record.frameId); };',
  '  globalThis.__auroraDeliverListener = payload => {',
  '    const record = listeners.get(payload.listenerId); if (!record) return;',
  '    const type = String(payload.event.type || "").toLowerCase(); const EventType = payload.event.__auroraMediaQuery ? MediaQueryListEvent : type.startsWith("pointer") ? PointerEvent : type.startsWith("touch") ? TouchEvent : type.startsWith("key") ? KeyboardEvent : type === "wheel" ? WheelEvent : type.startsWith("mouse") || type === "click" || type === "dblclick" || type === "contextmenu" ? MouseEvent : type === "input" ? InputEvent : type === "focus" || type === "blur" || type === "focusin" || type === "focusout" ? FocusEvent : type === "submit" ? SubmitEvent : Event;',
  '    const event = Object.assign(Object.create(EventType.prototype), payload.event);',
  '    if (EventType === TouchEvent) { event.touches = makeTouchList(payload.event.touches); event.targetTouches = makeTouchList(payload.event.targetTouches); event.changedTouches = makeTouchList(payload.event.changedTouches); }',
  '    if (EventType === SubmitEvent) event.submitter = decode(payload.event.submitter);',
  '    event.target = decode(payload.event.target); event.currentTarget = decode(payload.event.currentTarget);',
  '    event.preventDefault = () => rpc({ op: "event.control", eventId: payload.eventId, action: "preventDefault" });',
  '    event.stopPropagation = () => rpc({ op: "event.control", eventId: payload.eventId, action: "stopPropagation" });',
  '    event.stopImmediatePropagation = () => rpc({ op: "event.control", eventId: payload.eventId, action: "stopImmediatePropagation" });',
  '    try { if (typeof record.callback === "function") record.callback.call(event.currentTarget, event); else record.callback.handleEvent(event); }',
  '    finally { if (record.once) { listeners.delete(record.id); globalListeners.delete(record.id); try { rpc({ op: "event.remove", target: record.targetKind, id: record.targetId, listenerId: record.id }); } catch {} } }',
  '  };',
  '  globalThis.__auroraDeliverTimer = (id, timestamp, isFrame) => {',
  '    const record = timers.get(id); if (!record) return;',
  '    if (!record.repeat || isFrame || record.frame) timers.delete(id);',
  '    if (isFrame || record.frame) record.callback(Number(timestamp) || 0); else record.callback(...record.args);',
  '  };',
  '  globalThis.MutationRecord = class MutationRecord { constructor() { throw new TypeError("Illegal constructor"); } };',
  '  globalThis.MutationObserver = class MutationObserver {',
  '    constructor(callback) { if (typeof callback !== "function") throw new TypeError("MutationObserver callback must be a function"); this._callback = callback; this._id = rpc({ op: "mutation.create" }); mutationObservers.set(this._id, this); }',
  '    observe(target, options = {}) { if (!target || !Number.isSafeInteger(target.__auroraNodeId)) throw new TypeError("observe target must be a DOM node"); const hasFilter = options.attributeFilter !== undefined; const attributeOldValue = !!options.attributeOldValue; const characterDataOldValue = !!options.characterDataOldValue; const attributes = options.attributes === undefined ? attributeOldValue || hasFilter : !!options.attributes; const characterData = options.characterData === undefined ? characterDataOldValue : !!options.characterData; const normalized = { childList: !!options.childList, attributes, characterData, subtree: !!options.subtree, attributeOldValue, characterDataOldValue, attributeFilter: hasFilter ? Array.from(options.attributeFilter, String) : undefined }; if (!normalized.childList && !attributes && !characterData) throw new TypeError("At least one MutationObserver option must be true"); if ((attributeOldValue || hasFilter) && !attributes) throw new TypeError("attributeOldValue and attributeFilter require attributes"); if (characterDataOldValue && !characterData) throw new TypeError("characterDataOldValue requires characterData"); rpc({ op: "mutation.observe", id: this._id, target: encode(target), options: normalized }); }',
  '    disconnect() { rpc({ op: "mutation.disconnect", id: this._id }); }',
  '    takeRecords() { return rpc({ op: "mutation.take", id: this._id }); }',
  '  };',
  '  const resizeObservers = new Set(); let resizeObserverTargetCount = 0;',
  '  const resizeObserverEntryToken = {}, resizeObserverSizeToken = {};',
  '  class ResizeObserverSize { constructor(token, inlineSize, blockSize) { if (token !== resizeObserverSizeToken) throw new TypeError("Illegal constructor"); this.inlineSize = inlineSize; this.blockSize = blockSize; Object.defineProperty(this, Symbol.toStringTag, { value: "ResizeObserverSize" }); Object.freeze(this); } }',
  '  class ResizeObserverEntry { constructor(token, target, contentWidth, contentHeight, borderWidth, borderHeight, pixelRatio) { if (token !== resizeObserverEntryToken) throw new TypeError("Illegal constructor"); this.target = target; const rect = { x: 0, y: 0, top: 0, left: 0, width: contentWidth, height: contentHeight, right: contentWidth, bottom: contentHeight, toJSON() { return { x: this.x, y: this.y, top: this.top, left: this.left, right: this.right, bottom: this.bottom, width: this.width, height: this.height }; } }; Object.defineProperty(rect, Symbol.toStringTag, { value: "DOMRectReadOnly" }); this.contentRect = Object.freeze(rect); this.contentBoxSize = Object.freeze([new ResizeObserverSize(resizeObserverSizeToken, contentWidth, contentHeight)]); this.borderBoxSize = Object.freeze([new ResizeObserverSize(resizeObserverSizeToken, borderWidth, borderHeight)]); this.devicePixelContentBoxSize = Object.freeze([new ResizeObserverSize(resizeObserverSizeToken, Math.round(contentWidth * pixelRatio), Math.round(contentHeight * pixelRatio))]); Object.defineProperty(this, Symbol.toStringTag, { value: "ResizeObserverEntry" }); Object.freeze(this); } }',
  '  class ResizeObserver { constructor(callback) { if (typeof callback !== "function") throw new TypeError("ResizeObserver callback must be a function"); if (resizeObservers.size >= 64) throw new RangeError("Android pages are limited to 64 ResizeObservers"); this._callback = callback; this._targets = new Map(); this._records = []; resizeObservers.add(this); }',
  '    observe(target, options = {}) { if (!target || !Number.isSafeInteger(target.__auroraNodeId) || Number(target.nodeType) !== 1) throw new TypeError("ResizeObserver.observe expects an Element"); const box = String(options?.box ?? "content-box"); if (!["content-box", "border-box", "device-pixel-content-box"].includes(box)) throw new TypeError("Invalid ResizeObserver box option"); const prior = this._targets.get(target); if (!prior) { if (resizeObserverTargetCount >= 256) throw new RangeError("Android pages are limited to 256 observed ResizeObserver targets"); this._targets.set(target, { box, width: NaN, height: NaN }); resizeObserverTargetCount++; rpc({ op: "resize.observe" }); } else { prior.box = box; prior.width = NaN; prior.height = NaN; rpc({ op: "resize.request" }); } resizeObservers.add(this); }',
  '    unobserve(target) { if (!this._targets.delete(target)) return; resizeObserverTargetCount = Math.max(0, resizeObserverTargetCount - 1); rpc({ op: "resize.unobserve" }); if (!this._targets.size) resizeObservers.delete(this); }',
  '    disconnect() { for (const target of [...this._targets.keys()]) this.unobserve(target); this._records.length = 0; }',
  '    takeRecords() { const records = this._records; this._records = []; return records; } }',
  '  Object.defineProperty(ResizeObserver.prototype, Symbol.toStringTag, { value: "ResizeObserver" }); Object.defineProperty(ResizeObserverEntry.prototype, Symbol.toStringTag, { value: "ResizeObserverEntry" }); Object.defineProperty(ResizeObserverSize.prototype, Symbol.toStringTag, { value: "ResizeObserverSize" }); Object.assign(globalThis, { ResizeObserver, ResizeObserverEntry, ResizeObserverSize });',
  '  globalThis.__auroraDeliverResizeObservers = () => { for (const observer of [...resizeObservers]) { const entries = []; for (const [target, record] of observer._targets) { let borderWidth = Number(target.offsetWidth) || 0, borderHeight = Number(target.offsetHeight) || 0, clientWidth = Number(target.clientWidth) || 0, clientHeight = Number(target.clientHeight) || 0; const computed = getComputedStyle(target), paddingX = (parseFloat(computed.paddingLeft) || 0) + (parseFloat(computed.paddingRight) || 0), paddingY = (parseFloat(computed.paddingTop) || 0) + (parseFloat(computed.paddingBottom) || 0), contentWidth = Math.max(0, clientWidth - paddingX), contentHeight = Math.max(0, clientHeight - paddingY), pixelRatio = Math.max(1, Number(globalThis.devicePixelRatio) || 1); const width = record.box === "border-box" ? borderWidth : record.box === "device-pixel-content-box" ? Math.round(contentWidth * pixelRatio) : contentWidth, height = record.box === "border-box" ? borderHeight : record.box === "device-pixel-content-box" ? Math.round(contentHeight * pixelRatio) : contentHeight; if (width !== record.width || height !== record.height) { record.width = width; record.height = height; entries.push(new ResizeObserverEntry(resizeObserverEntryToken, target, contentWidth, contentHeight, borderWidth, borderHeight, pixelRatio)); } } if (entries.length) { try { observer._callback(entries, observer); } catch (error) { try { console.error(error); } catch {} } } } };',
  '  globalThis.__auroraDeliverMutation = payload => {',
  '    const observer = mutationObservers.get(payload.id); if (!observer) return;',
  '    const records = payload.records.map(record => { const result = Object.assign(Object.create(MutationRecord.prototype), record); for (const key of ["target", "previousSibling", "nextSibling"]) result[key] = decode(record[key]); for (const key of ["addedNodes", "removedNodes"]) result[key] = decode(record[key] || []); return result; });',
  '    observer._callback(records, observer);',
  '  };',
  ...INTERSECTION_OBSERVER_SOURCE.split('\n'),
  '})();',
].join('\n');

function isRecord(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function cssName(value: string): string {
  return value.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
}

function boundedString(value: unknown, limit = MAX_DOM_STRING_CHARS): string {
  const result = String(value ?? '');
  if (result.length > limit) throw new Error('Guest DOM string exceeds the Android limit');
  return result;
}

function decodeTextDecoderChunk(value: unknown, expectedBytes: number): Uint8Array {
  const encoded = boundedString(value, Math.ceil(MAX_TEXT_DECODER_CHUNK_BYTES / 3) * 4);
  if (encoded.length !== Math.ceil(expectedBytes / 3) * 4 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
    throw new TypeError('Invalid Android TextDecoder byte encoding');
  }
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const bytes = new Uint8Array(expectedBytes);
  let output = 0;
  for (let index = 0; index < encoded.length; index += 4) {
    const first = alphabet.indexOf(encoded[index]);
    const second = alphabet.indexOf(encoded[index + 1]);
    const thirdCharacter = encoded[index + 2];
    const fourthCharacter = encoded[index + 3];
    const third = thirdCharacter === '=' ? 0 : alphabet.indexOf(thirdCharacter);
    const fourth = fourthCharacter === '=' ? 0 : alphabet.indexOf(fourthCharacter);
    if (first < 0 || second < 0 || third < 0 || fourth < 0 ||
        (thirdCharacter === '=' && fourthCharacter !== '=') ||
        (index + 4 < encoded.length && (thirdCharacter === '=' || fourthCharacter === '='))) {
      throw new TypeError('Invalid Android TextDecoder byte encoding');
    }
    const word = (first << 18) | (second << 12) | (third << 6) | fourth;
    if (output < expectedBytes) bytes[output++] = (word >> 16) & 255;
    if (output < expectedBytes && thirdCharacter !== '=') bytes[output++] = (word >> 8) & 255;
    if (output < expectedBytes && fourthCharacter !== '=') bytes[output++] = word & 255;
  }
  if (output !== expectedBytes) throw new TypeError('Invalid Android TextDecoder byte length');
  return bytes;
}

function isDomNode(value: any): boolean {
  return !!value && typeof value === 'object' && Number.isSafeInteger(value.uid) &&
    Number.isInteger(value.nodeType) && Array.isArray(value.childNodes);
}

function serializableEvent(event: any, nodeRef: (node: any) => number): Record<string, unknown> {
  const fields = [
    'type', 'bubbles', 'cancelable', 'defaultPrevented', 'eventPhase', 'clientX', 'clientY',
    'pageX', 'pageY', 'screenX', 'screenY', 'movementX', 'movementY', 'button', 'buttons',
    'altKey', 'ctrlKey', 'shiftKey', 'metaKey', 'key', 'code', 'location', 'keyCode', 'which', 'repeat',
    'pointerId', 'pointerType', 'isPrimary', 'width', 'height', 'pressure', 'tangentialPressure', 'tiltX', 'tiltY', 'twist', 'deltaX', 'deltaY', 'deltaZ', 'deltaMode', 'data',
    'inputType', 'isComposing', 'detail', 'composed', 'media', 'matches', 'timeStamp', 'isTrusted',
  ];
  const result: Record<string, unknown> = {};
  for (const field of fields) {
    const value = event?.[field];
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) result[field] = value;
    else if (field === 'detail' && value !== undefined) {
      try {
        const detail = JSON.stringify(value);
        if (detail && detail.length <= MAX_DOM_STRING_CHARS) result[field] = JSON.parse(detail);
      } catch { /* Non-serializable detail stays unavailable in the Android bridge. */ }
    }
  }
  for (const field of ['touches', 'targetTouches', 'changedTouches']) {
    const touches = event?.[field];
    if (!Array.isArray(touches)) continue;
    result[field] = touches.slice(0, 10).map(touch => ({
      identifier: Number(touch?.identifier) || 0,
      screenX: Number(touch?.screenX) || 0, screenY: Number(touch?.screenY) || 0,
      clientX: Number(touch?.clientX) || 0, clientY: Number(touch?.clientY) || 0,
      pageX: Number(touch?.pageX) || 0, pageY: Number(touch?.pageY) || 0,
      radiusX: Number(touch?.radiusX) || 0, radiusY: Number(touch?.radiusY) || 0,
      rotationAngle: Number(touch?.rotationAngle) || 0, force: Number(touch?.force) || 0,
      target: isDomNode(touch?.target) ? { __auroraNode: nodeRef(touch.target) } : null,
    }));
  }
  result.submitter = isDomNode(event?.submitter) ? { __auroraNode: nodeRef(event.submitter) } : null;
  result.target = isDomNode(event?.target) ? { __auroraNode: nodeRef(event.target) } : { __auroraWindow: true };
  result.currentTarget = isDomNode(event?.currentTarget) ? { __auroraNode: nodeRef(event.currentTarget) } : { __auroraWindow: true };
  return result;
}

export class AndroidGuestScriptRuntime implements EngineScriptRuntime {
  consoleSink: (level: string, args: any[]) => void = () => {};
  onError: (err: any, source: string) => void = () => {};
  private readonly nodeById = new Map<number, any>();
  private readonly eventListeners = new Map<number, { target: any; listener: EventListener; handler: (event: EngineEvent) => void }>();
  private readonly windowListeners = new Map<number, { listener: EventListener; handler: (event: EngineEvent) => void }>();
  private readonly mediaQueries = new Map<number, { query: string; matches: boolean; listeners: Set<number> }>();
  private readonly mediaListenerToQuery = new Map<number, number>();
  private readonly guestTimers = new Map<number, { kind: 'timer' | 'frame'; schedulerId: number }>();
  private readonly mutationObservers = new Map<number, number>();
  private readonly canvasGradients = new Map<number, any>();
  private readonly canvasGradientIds = new WeakMap<object, number>();
  private readonly canvasPatterns = new Map<number, any>();
  private readonly canvasPatternIds = new WeakMap<object, number>();
  private readonly canvasPaths = new Map<number, CanvasPath2D>();
  private readonly cssObjects = new Map<number, { kind: string; value: any; sheet: any; parentRule: any | null }>();
  private readonly cssObjectIds = new WeakMap<object, number>();
  private readonly fontBridge?: AndroidFontBridge;
  private readonly pageCanvases = new Set<CanvasRecorder>();
  private readonly eventsById = new Map<number, EngineEvent>();
  private readonly queuedGuestCalls: Array<{ source: string; filename: string; releaseEvent?: number; module: boolean }> = [];
  private nextListenerId = 1;
  private nextFetchId = 1;
  private nextCryptoDigestId = 1;
  private nextTextDecoderId = 1;
  private nextHtmlParseTransferId = 1;
  private nextEventId = 1;
  private nextMediaId = 1;
  private nextGradientId = 1;
  private nextPatternId = 1;
  private nextCanvasPathId = 1;
  private nextCssObjectId = 1;
  private nextCanvasPixelTransferId = 1;
  private nextDialogModalOrder = 1;
  private evaluating = false;
  private disposed = false;
  private documentTitle = '';
  private documentVisibilityState: 'visible' | 'hidden' = 'visible';
  private readonly localStorageAreasByOrigin = new Map<string, Map<string, string>>();
  private readonly fetchRequests = new Map<number, AndroidFetchRecord>();
  private readonly cssReplacements = new Map<number, AndroidCssReplacementRecord>();
  private readonly completedCssReplacementDiagnostics: Array<{
    state: string; stage: string; loaderCalls: number;
    loaderResults: Array<{ nullResult: boolean; length: number; containsImport: boolean }>;
  }> = [];
  private readonly cssReplacementBySheet = new WeakMap<object, AndroidCssReplacementController>();
  private readonly cryptoDigestTransfers = new Map<number, AndroidCryptoDigestTransfer>();
  private readonly textDecoders = new Map<number, AndroidTextDecoderRecord>();
  private readonly activeNativeTextDecoders = new Set<number>();
  private readonly htmlParseTransfers = new Map<number, AndroidHtmlParseTransfer>();
  private readonly imageDecodeTransfers = new Map<number, AndroidImageDecodeTransfer>();
  private readonly recentImageDecodeDiagnostics: Array<{
    stage: string; inputLength: number; receivedLength: number; nativeStatus: number | null;
    responseLength: number | null; outcome: string;
  }> = [];
  private readonly canvasPixelTransfers = new Map<number, CanvasPixelTransfer>();
  private readonly imageLoadGenerations = new WeakMap<object, number>();
  private readonly origin: string;
  private readonly unsubscribePainted?: () => void;
  private resizeObserverTargetCount = 0;
  private intersectionObserverTargetCount = 0;
  private nextImageDecodeId = 1;
  private nextCssReplacementId = 1;

  constructor(
    private readonly engine: RenderEngine,
    private readonly nativeEval: GuestEval,
    private readonly nativeDispose: GuestDispose,
    private readonly scheduler: SchedulerBackend,
    private readonly fetchBridge?: AndroidFetchBridge,
    private readonly nativePixelReadback?: CanvasPixelReadback,
    fontBridge?: AndroidFontBridge,
    private readonly cryptoBridge?: AndroidCryptoBridge,
    private readonly textDecoderBridge?: AndroidTextDecoderBridge,
    private readonly imageDecodeBridge?: AndroidImageDecodeBridge,
    private readonly stylesheetTextLoader?: AndroidStylesheetTextLoader,
    private readonly storageBridge?: AndroidStorageBridge,
  ) {
    this.fontBridge = fontBridge;
    this.origin = this.originFor(this.engine.currentUrl);
    if (browserHistory.index < 0) {
      browserHistory.entries.push(this.engine.currentUrl);
      browserHistory.states.push(null);
      browserHistory.index = 0;
    } else if (browserHistory.entries[browserHistory.index] !== this.engine.currentUrl) {
      browserHistory.entries.splice(browserHistory.index + 1);
      browserHistory.states.splice(browserHistory.index + 1);
      browserHistory.entries.push(this.engine.currentUrl);
      browserHistory.states.push(null);
      browserHistory.index = browserHistory.entries.length - 1;
    }
    this.remember(this.engine.document);
    if (typeof this.engine.on === 'function') {
      this.unsubscribePainted = this.engine.on('painted', () => {
        if (this.disposed) return;
        if (this.resizeObserverTargetCount > 0) this.evaluateGuest('globalThis.__auroraDeliverResizeObservers()', '<ResizeObserver>');
        if (this.intersectionObserverTargetCount > 0) this.evaluateGuest('globalThis.__auroraDeliverIntersectionObservers()', '<IntersectionObserver>');
      });
    }
    const bootstrapFilename = '<aurora-android-bootstrap>';
    const bootstrapErrors: unknown[] = [];
    const previousOnError = this.onError;
    this.onError = (error, source) => {
      if (source === bootstrapFilename) bootstrapErrors.push(error);
      else previousOnError(error, source);
    };
    try {
      const route = typeof __AURORA_JS1D_QUALIFICATION_ROUTE__ === 'undefined'
        ? 'shared' : __AURORA_JS1D_QUALIFICATION_ROUTE__;
      const sharedFacade = `${DOM_TOKEN_LIST_GUEST_FACADE_SOURCE}\nconst classListCache = new Map();\nfunction classList(id) { if (classListCache.has(id)) return classListCache.get(id); const list = createAuroraDomTokenList(Object.create(null), { get: key => rpc({ op: 'classList.get', id, key }), set: value => rpc({ op: 'classList.set', id, value }), call: (method, args) => rpc({ op: 'classList.call', id, method, args: args.map(encode) }) }, { iterableHelpers: false, reflectTarget: false, toStringFallback: true }); classListCache.set(id, list); return list; }`;
      // Reconstructed from the JS-1D historical guest facade. This trusted
      // build-only route preserves the same host RPC contract and current fixes.
      const legacyFacade = `const classListCache = new Map();\nfunction classList(id) { if (classListCache.has(id)) return classListCache.get(id); const proxy = new Proxy(Object.create(null), { get(_target, key) { if (key === Symbol.toStringTag) return 'DOMTokenList'; if (key === Symbol.iterator) return function*(){ const length = rpc({ op: 'classList.get', id, key: 'length' }); for (let index = 0; index < length; index++) yield rpc({ op: 'classList.call', id, method: 'item', args: [index] }); }; if (typeof key === 'string' && /^(0|[1-9]\\d*)$/.test(key)) return rpc({ op: 'classList.call', id, method: 'item', args: [Number(key)] }) ?? undefined; if (['add','remove','contains','toggle','item','replace'].includes(key)) return (...args) => rpc({ op: 'classList.call', id, method: String(key), args: args.map(encode) }); if (key === 'forEach') return (callback, thisArg) => { const length = rpc({ op: 'classList.get', id, key: 'length' }); for (let index = 0; index < length; index++) callback.call(thisArg, rpc({ op: 'classList.call', id, method: 'item', args: [index] }), index, proxy); }; if (key === 'length' || key === 'value') return rpc({ op: 'classList.get', id, key: String(key) }); if (key === 'toString') return () => rpc({ op: 'classList.get', id, key: 'value' }); return undefined; }, set(_target, key, value) { if (key === 'value') { rpc({ op: 'classList.set', id, value: String(value) }); return true; } return false; } }); classListCache.set(id, proxy); return proxy; }`;
      const sharedBootstrap = BOOTSTRAP.replace('__AURORA_SHARED_DOM_TOKEN_LIST_FACADE__', route === 'shared' ? sharedFacade : legacyFacade);
      this.evaluateGuest([sharedBootstrap, NODE_TRAVERSAL_API_SOURCE, DOM_MATRIX_API_SOURCE, SELECTION_API_SOURCE].join('\n;\n'), bootstrapFilename);
    } finally {
      this.onError = previousOnError;
    }
    for (const error of bootstrapErrors) {
      const detail = error instanceof Error ? error.message : 'Android guest bootstrap failed';
      this.engine.log(`[android-guest-bootstrap] ${detail}`, 'error', 'engine');
    }
  }

  evalScript(code: string, filename = '<page>'): void {
    if (!this.disposed) this.evaluateGuest(String(code), String(filename));
  }

  evalModule(code: string, filename = '<module>'): void {
    if (!this.disposed) this.evaluateGuest(String(code), String(filename), undefined, true);
  }

  setVisibilityState(state: 'visible' | 'hidden'): boolean {
    if (this.disposed || (state !== 'visible' && state !== 'hidden') || this.documentVisibilityState === state) return false;
    this.documentVisibilityState = state;
    this.evaluateGuest('document.dispatchEvent(new Event("visibilitychange"))', '<visibilitychange>');
    return true;
  }

  /** Host-context-only snapshot for trusted JS-1D qualification. */
  qualificationOwnershipSnapshot() {
    return {
      route: typeof __AURORA_JS1D_QUALIFICATION_ROUTE__ === 'undefined'
        ? 'shared' : __AURORA_JS1D_QUALIFICATION_ROUTE__,
      disposed: this.disposed,
      retainedNodeReferences: this.nodeById.size,
      retainedEventReferences: this.eventsById.size,
      eventListeners: this.eventListeners.size,
      windowListeners: this.windowListeners.size,
      queuedGuestCallbacks: this.queuedGuestCalls.length,
      guestTimers: this.guestTimers.size,
      guestTimerCallbacks: [...this.guestTimers.values()].filter(timer => timer.kind === 'timer').length,
      guestFrameCallbacks: [...this.guestTimers.values()].filter(timer => timer.kind === 'frame').length,
      mutationObserverHandles: this.mutationObservers.size,
      mutationObserverActiveRegistrations: [...this.mutationObservers.values()]
        .reduce((total, id) => total + mutationObserverOwnership(id).activeRegistrations, 0),
      mutationObserverQueuedRecords: [...this.mutationObservers.values()]
        .reduce((total, id) => total + mutationObserverOwnership(id).queuedRecords, 0),
      mutationObserverDeliveryQueued: [...this.mutationObservers.values()]
        .some(id => mutationObserverOwnership(id).deliveryQueued),
      resizeObserverTargets: this.resizeObserverTargetCount,
      intersectionObserverTargets: this.intersectionObserverTargetCount,
      fetchRequests: this.fetchRequests.size,
      cssReplacementCallbacks: this.cssReplacements.size,
      canvasReferences: this.pageCanvases.size + this.canvasGradients.size + this.canvasPatterns.size
        + this.canvasPaths.size + this.canvasPixelTransfers.size,
      imageDecodeCallbacks: this.imageDecodeTransfers.size,
      textDecoderReferences: this.textDecoders.size + this.activeNativeTextDecoders.size,
    };
  }

  fireWindowEvent(event: EngineEvent): void {
    for (const [id, record] of [...this.windowListeners]) {
      if (record.listener.type !== event.type) continue;
      this.deliverEvent(id, event, record.listener, true);
      if (record.listener.once) this.removeGuestListener(id);
    }
  }

  fireMediaQueryChanges(): void {
    for (const [id, record] of this.mediaQueries) {
      const matches = this.engine.evaluateMediaQuery(record.query);
      if (matches === record.matches) continue;
      record.matches = matches;
      for (const listenerId of [...record.listeners]) this.deliverMediaChange(id, listenerId, record.query, matches);
    }
  }

  dispatchGuestRpc(requestJson: string): string {
    try {
      if (this.disposed) throw new Error('Android page is closed');
      if (typeof requestJson !== 'string' || requestJson.length > MAX_RPC_REQUEST_CHARS) {
        throw new Error('Guest API request exceeds the Android bridge limit');
      }
      const request = JSON.parse(requestJson);
      if (!isRecord(request) || typeof request.op !== 'string') throw new Error('Invalid guest API request');
      const result = this.dispatch(request);
      const json = JSON.stringify(result === undefined ? null : result);
      if (json.length > MAX_RPC_RESPONSE_CHARS) throw new Error('Guest API response exceeds the Android bridge limit');
      return json;
    } catch (error: any) {
      const message = String(error?.message ?? error).slice(0, 512);
      const errorName = String(error?.name ?? 'Error').slice(0, 64);
      return JSON.stringify({ __auroraError: message, __auroraErrorName: errorName });
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.resizeObserverTargetCount = 0;
    this.intersectionObserverTargetCount = 0;
    this.unsubscribePainted?.();
    for (const [id, listener] of this.eventListeners) listener.target.removeEventListener(listener.listener.type, listener.handler, listener.listener.capture);
    for (const [id, listener] of this.windowListeners) this.windowListeners.delete(id);
    this.mediaQueries.clear();
    this.mediaListenerToQuery.clear();
    for (const timer of this.guestTimers.values()) {
      if (timer.kind === 'frame') this.scheduler.cancelFrame(timer.schedulerId);
      else this.scheduler.clearTimeout(timer.schedulerId);
    }
    this.eventListeners.clear();
    this.windowListeners.clear();
    this.guestTimers.clear();
    this.eventsById.clear();
    for (const observerId of this.mutationObservers.values()) destroyMutationObserver(observerId);
    this.mutationObservers.clear();
    for (const replacement of this.cssReplacements.values()) replacement.controller.abort();
    this.cssReplacements.clear();
    for (const recorder of this.pageCanvases) recorder.onChange = null;
    this.pageCanvases.clear();
    this.canvasGradients.clear();
    this.canvasPatterns.clear();
    this.canvasPaths.clear();
    this.cssObjects.clear();
    try { this.fontBridge?.dispose(); } catch { /* Font cache cleanup is best effort during page teardown. */ }
    for (const request of this.fetchRequests.values()) {
      if (request.nativeId === undefined) continue;
      try { this.fetchBridge?.cancel(request.nativeId); } catch { /* Request cancellation is best effort during page teardown. */ }
    }
    this.fetchRequests.clear();
    this.cryptoDigestTransfers.clear();
    for (const id of this.activeNativeTextDecoders) {
      try { this.textDecoderBridge?.release(id); } catch { /* Decoder teardown is best effort during navigation. */ }
    }
    this.activeNativeTextDecoders.clear();
    this.textDecoders.clear();
    this.htmlParseTransfers.clear();
    for (const transfer of this.imageDecodeTransfers.values()) {
      if (transfer.nativeId !== undefined) {
        try { this.imageDecodeBridge?.cancel(transfer.nativeId); } catch { /* Image decode teardown is best effort. */ }
      }
      transfer.chunks.length = 0;
    }
    this.imageDecodeTransfers.clear();
    this.canvasPixelTransfers.clear();
    this.queuedGuestCalls.length = 0;
    this.nodeById.clear();
    try { this.nativeDispose(); } catch { /* Native teardown is best effort after owner-thread close. */ }
  }

  private evaluateGuest(source: string, filename: string, releaseEvent?: number, module = false): void {
    if (this.disposed) return;
    if (this.evaluating) {
      if (this.queuedGuestCalls.length >= MAX_QUEUED_CALLBACKS) {
        this.onError(new Error('Android guest callback queue is full'), filename);
        if (releaseEvent !== undefined) this.eventsById.delete(releaseEvent);
        return;
      }
      this.queuedGuestCalls.push({ source, filename, releaseEvent, module });
      return;
    }
    this.evaluating = true;
    try {
      const outcome = this.nativeEval(source, filename, module, this.origin);
      const errorResult = outcome && typeof outcome === 'object'
        ? Object.getOwnPropertyDescriptor(outcome, '__auroraGuestError')?.value
        : undefined;
      if (typeof errorResult === 'string') throw new Error(errorResult);
    } catch (error) {
      this.onError(error, filename);
    } finally {
      this.evaluating = false;
      if (releaseEvent !== undefined) this.eventsById.delete(releaseEvent);
    }
    this.drainGuestCalls();
  }

  private drainGuestCalls(): void {
    while (!this.disposed && !this.evaluating && this.queuedGuestCalls.length) {
      const next = this.queuedGuestCalls.shift()!;
      this.evaluateGuest(next.source, next.filename, next.releaseEvent, next.module);
    }
  }

  private remember(node: any): number {
    if (!isDomNode(node)) throw new Error('Guest API value is not an Aurora DOM node');
    if (!this.nodeById.has(node.uid)) {
      if (this.nodeById.size >= MAX_NODES) throw new Error('Android page exceeded its DOM bridge node limit');
      this.nodeById.set(node.uid, node);
    }
    return node.uid;
  }

  private node(id: unknown): any {
    if (!Number.isSafeInteger(id)) throw new Error('Invalid Aurora node reference');
    const node = this.nodeById.get(Number(id));
    if (!node) throw new Error('Aurora node reference is stale or unknown');
    return node;
  }

  private value(value: any, depth = 0): any {
    if (depth > 5) return null;
    if (isDomNode(value)) return { __auroraNode: this.remember(value) };
    if (value && typeof value === 'object' && typeof value.addColorStop === 'function' && value.kind === 'gradient') {
      let id = this.canvasGradientIds.get(value);
      if (!id) {
        id = this.nextGradientId++;
        this.canvasGradientIds.set(value, id);
        this.canvasGradients.set(id, value);
      }
      return { __auroraGradient: id };
    }
    if (value && typeof value === 'object' && typeof value.setTransform === 'function' && value.kind === 'pattern') {
      let id = this.canvasPatternIds.get(value);
      if (!id) {
        id = this.nextPatternId++;
        this.canvasPatternIds.set(value, id);
        this.canvasPatterns.set(id, value);
      }
      return { __auroraPattern: id };
    }
    if (Array.isArray(value)) return value.slice(0, MAX_QUERY_RESULTS).map(item => this.value(item, depth + 1));
    if (typeof value === 'string') return value.slice(0, MAX_DOM_STRING_CHARS);
    if (value === null || ['number', 'boolean'].includes(typeof value)) return value;
    if (isRecord(value)) {
      const safe: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value).slice(0, 128)) {
        if (typeof item === 'function' || typeof item === 'symbol' || key.startsWith('_')) continue;
        safe[key] = this.value(item, depth + 1);
      }
      return safe;
    }
    return null;
  }

  private collectionValue(items: any[], kind: 'NodeList' | 'HTMLCollection'): Record<string, any> {
    return { auroraCollection: kind, items: items.slice(0, MAX_QUERY_RESULTS) };
  }

  private liveCollectionValue(source: any, key: string, kind: 'NodeList' | 'HTMLCollection', query?: string): Record<string, any> {
    return {
      auroraCollection: kind,
      items: [],
      sourceNode: this.remember(source),
      sourceKey: key,
      sourceQuery: query,
    };
  }

  private liveCollectionItems(request: Record<string, any>): any[] {
    if (typeof request.key !== 'string') throw new Error('Invalid Aurora live collection source');
    const source = this.node(request.id);
    let items: any[];
    switch (request.key) {
      case 'childNodes': items = source.childNodes; break;
      case 'children': items = source.children ?? []; break;
      case 'forms': items = this.engine.document.getElementsByTagName('form'); break;
      case 'images': items = this.engine.document.getElementsByTagName('img'); break;
      case 'scripts': items = this.engine.document.scripts; break;
      case 'links': items = [...this.engine.document.getElementsByTagName('a'), ...this.engine.document.getElementsByTagName('area')]
        .filter((element: any) => element.hasAttribute('href')); break;
      case 'anchors': items = this.engine.document.getElementsByTagName('a')
        .filter((element: any) => element.hasAttribute('name')); break;
      case 'getElementsByTagName': items = source.getElementsByTagName(boundedString(request.query, 8192)); break;
      case 'getElementsByClassName': items = source.getElementsByClassName(boundedString(request.query, 8192)); break;
      case 'getElementsByName': items = [...source.descendants()]
        .filter((node: any) => node.nodeType === 1 && node.getAttribute('name') === boundedString(request.query, 8192)); break;
      case 'elements':
      case 'formControlsNamedItem': {
        const controls = [...new Set([
          ...this.engine.document.querySelectorAll('input,select,textarea,button,fieldset,object,output'),
          ...source.querySelectorAll('input,select,textarea,button,fieldset,object,output'),
        ])].filter((element: any) => element.form === source);
        items = request.key === 'formControlsNamedItem'
          ? controls.filter((element: any) => element.getAttribute('name') === boundedString(request.query, 8192))
          : controls;
        break;
      }
      case 'options': items = source.querySelectorAll('option'); break;
      case 'selectedOptions': items = source.querySelectorAll('option').filter((option: any) => option.selected); break;
      default: throw new Error('Unsupported Aurora live collection source');
    }
    if (!Array.isArray(items)) throw new Error('Aurora live collection returned invalid items');
    if (items.length > MAX_QUERY_RESULTS) throw new Error('Aurora live collection exceeded the Android result limit');
    return items;
  }

  private decode(value: any): any {
    if (Array.isArray(value)) return value.map(item => this.decode(item));
    if (isRecord(value) && Object.keys(value).length === 1 && Number.isSafeInteger(value.__auroraNode)) return this.node(value.__auroraNode);
    if (isRecord(value) && Object.keys(value).length === 1 && Number.isSafeInteger(value.__auroraGradient)) {
      const gradient = this.canvasGradients.get(Number(value.__auroraGradient));
      if (!gradient) throw new Error('Unknown Android Canvas gradient');
      return gradient;
    }
    if (isRecord(value) && Object.keys(value).length === 1 && Number.isSafeInteger(value.__auroraPattern)) {
      const pattern = this.canvasPatterns.get(Number(value.__auroraPattern));
      if (!pattern) throw new Error('Unknown Android Canvas pattern');
      return pattern;
    }
    if (isRecord(value) && Object.keys(value).length === 1 && Number.isSafeInteger(value.__auroraCanvasPath)) {
      const path = this.canvasPaths.get(Number(value.__auroraCanvasPath));
      if (!path) throw new Error('Unknown Android Canvas Path2D');
      return path;
    }
    if (isRecord(value)) {
      const safe: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value).slice(0, 64)) safe[String(key).slice(0, 128)] = this.decode(item);
      return safe;
    }
    if (typeof value === 'string' && value.length > MAX_DOM_STRING_CHARS) throw new Error('Guest value exceeds the Android limit');
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) return value;
    return null;
  }

  private dispatch(request: Record<string, any>): any {
    switch (request.op) {
      case 'document.get': return this.documentGet(request.key);
      case 'document.set': return this.documentSet(request.key, request.value);
      case 'document.call': return this.documentCall(request.method, request.args);
      case 'collection.get': return this.value(this.liveCollectionItems(request));
      case 'node.get': return this.nodeGet(request.id, request.key);
      case 'node.has': return this.nodeHas(request.id, request.key);
      case 'node.set': return this.nodeSet(request.id, request.key, request.value);
      case 'node.call': return this.nodeCall(request.id, request.method, request.args);
      case 'canvas.get': return this.canvasGet(request.id, request.key);
      case 'canvas.set': return this.canvasSet(request.id, request.key, request.value);
      case 'canvas.call': return this.canvasCall(request.id, request.method, request.args);
      case 'canvas.release': return this.canvasRelease(request.id);
      case 'canvas.pixel.begin': return this.canvasPixelBegin(request);
      case 'canvas.pixel.chunk': return this.canvasPixelChunk(request);
      case 'canvas.pixel.commit': return this.canvasPixelCommit(request.transferId);
      case 'canvas.gradientStop': return this.canvasGradientStop(request);
      case 'canvas.patternTransform': return this.canvasPatternTransform(request);
      case 'canvas.path.create': return this.canvasPathCreate(request);
      case 'canvas.path.call': return this.canvasPathCall(request);
      case 'font.create': {
        if (!this.fontBridge || typeof request.family !== 'string' || typeof request.source !== 'string') {
          throw new Error('Android web FontFace is unavailable');
        }
        const family = boundedString(request.family, 128);
        const source = boundedString(request.source, 8192);
        const descriptors = this.decode(request.descriptors);
        if (!isRecord(descriptors)) throw new TypeError('Invalid Android FontFace descriptors');
        return this.fontBridge.create(family, source, descriptors);
      }
      case 'font.load': {
        if (!this.fontBridge) throw new Error('Android web FontFace is unavailable');
        return this.fontBridge.load(Number(request.id));
      }
      case 'font.load.start': {
        if (!this.fontBridge) throw new Error('Android web FontFace is unavailable');
        return this.fontBridge.startLoad(Number(request.id));
      }
      case 'font.load.poll': {
        if (!this.fontBridge) throw new Error('Android web FontFace is unavailable');
        return this.fontBridge.pollLoad(Number(request.id), Number(request.requestId));
      }
      case 'font.add': {
        if (!this.fontBridge) throw new Error('Android web FontFace is unavailable');
        this.fontBridge.add(Number(request.id));
        return true;
      }
      case 'font.delete': {
        if (!this.fontBridge) throw new Error('Android web FontFace is unavailable');
        return this.fontBridge.delete(Number(request.id));
      }
      case 'font.size': {
        if (!this.fontBridge) throw new Error('Android web FontFace is unavailable');
        return this.fontBridge.size();
      }
      case 'font.check': {
        if (!this.fontBridge) throw new Error('Android web FontFace is unavailable');
        return this.fontBridge.check(boundedString(request.font, 256));
      }
      case 'font.loadMatching': {
        if (!this.fontBridge) throw new Error('Android web FontFace is unavailable');
        return this.fontBridge.loadMatching(boundedString(request.font, 256));
      }
      case 'crypto.randomBytes': {
        const length = request.length;
        if (!Number.isSafeInteger(length) || length < 1 || length > MAX_CRYPTO_RANDOM_BYTES) {
          throw Object.assign(new Error('Android crypto byte request is outside the supported range'), { name: 'QuotaExceededError' });
        }
        if (!this.cryptoBridge) throw new Error('Android secure random source is unavailable');
        const encoded = this.cryptoBridge.randomBytes(length);
        const expectedLength = Math.ceil(length / 3) * 4;
        if (typeof encoded !== 'string' || encoded.length !== expectedLength ||
            !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
          throw new Error('Android secure random source returned invalid bytes');
        }
        return encoded;
      }
      case 'crypto.digest.start': return this.cryptoDigestStart(request);
      case 'crypto.digest.chunk': return this.cryptoDigestChunk(request);
      case 'crypto.digest.finish': return this.cryptoDigestFinish(request.id);
      case 'crypto.digest.release': return this.cryptoDigestTransfers.delete(Number(request.id));
      case 'text.decoder.create': return this.textDecoderCreate(request);
      case 'text.decoder.decode': return this.textDecoderDecode(request);
      case 'text.decoder.release': return this.textDecoderRelease(Number(request.id));
      case 'html.parse.begin': return this.htmlParseBegin(request.length);
      case 'html.parse.chunk': return this.htmlParseChunk(request.id, request.chunk);
      case 'html.parse.finish': return this.htmlParseFinish(request.id);
      case 'html.parse.release': return this.htmlParseTransfers.delete(Number(request.id));
      case 'selection.textOffset': return this.selectionTextOffset(request);
      case 'selection.paintRange': return this.selectionPaintRange(request);
      case 'image.decode.begin': return this.imageDecodeBegin(request);
      case 'image.decode.chunk': return this.imageDecodeChunk(request);
      case 'image.decode.finish': return this.imageDecodeFinish(request.id);
      case 'image.decode.poll': return this.imageDecodePoll(request.id);
      case 'image.decode.release': return this.imageDecodeRelease(request.id);
      case 'image.blob.begin': return this.imageBlobBegin(request);
      case 'image.blob.finish': return this.imageBlobFinish(request);
      case 'image.blob.cache': return this.imageBlobCache(request);
      case 'matrix.parse': return this.parseMatrix(request.input);
      case 'css.supports': return this.cssSupports(request.args);
      case 'css.registerProperty': return this.cssRegisterProperty(request.options);
      case 'window.get': return this.windowGet(request.key);
      case 'window.scroll': return this.windowScroll(request);
      case 'dialog.alert': return this.pageDialog('alert', request.value);
      case 'dialog.confirm': this.pageDialog('confirm', request.value); return true;
      case 'dialog.prompt': this.pageDialog('prompt', request.value); return null;
      case 'style.get': return this.styleGet(request.id, request.key);
      case 'style.set': return this.styleSet(request.id, request.key, request.value);
      case 'style.call': return this.styleCall(request.id, request.method, request.args);
      case 'cssom.list.get': return this.cssomListGet(request);
      case 'cssom.list.item': return this.cssomListItem(request);
      case 'cssom.sheet.call': return this.cssomSheetCall(request);
      case 'cssom.sheet.replace.start': return this.cssomSheetReplaceStart(request);
      case 'cssom.sheet.replace.poll': return this.cssomSheetReplacePoll(request.taskId);
      case 'cssom.sheet.replace.release': return this.cssomSheetReplaceRelease(request.taskId);
      case 'cssom.keyframes.call': return this.cssomKeyframesCall(request);
      case 'cssom.object.get': return this.cssomObjectGet(request);
      case 'cssom.object.set': return this.cssomObjectSet(request);
      case 'cssom.media.get': return this.cssomMediaGet(request);
      case 'cssom.media.item': return this.cssomMediaItem(request);
      case 'cssom.media.set': return this.cssomMediaSet(request);
      case 'cssom.media.call': return this.cssomMediaCall(request);
      case 'cssom.ruleStyle.get': return this.cssomRuleStyleGet(request);
      case 'cssom.ruleStyle.call': return this.cssomRuleStyleCall(request);
      case 'classList.get': return this.classListGet(request.id, request.key);
      case 'classList.set': return this.classListSet(request.id, request.value);
      case 'classList.call': return this.classListCall(request.id, request.method, request.args);
      case 'event.add': return this.addGuestListener(request);
      case 'event.remove': return this.removeGuestListener(Number(request.listenerId));
      case 'event.control': return this.eventControl(request);
      case 'event.dispatch': return this.dispatchSyntheticEvent(request);
      case 'location.get': return this.locationGet(request.key);
      case 'location.set': return this.locationSet(request.key, request.value);
      case 'navigate': return this.navigate(request.url);
      case 'url.parse': return this.parseUrl(request.input, request.base);
      case 'form.entries': return this.formEntries(request.id, request.submitter);
      case 'history.get': return this.historyGet(request.key);
      case 'history.push': return this.historyPush(request);
      case 'history.go': return this.historyGo(request.delta);
      case 'fetch.start': return this.fetchStart(request);
      case 'fetch.write': return this.fetchWrite(request);
      case 'fetch.commit': return this.fetchCommit(request.id);
      case 'fetch.poll': return this.fetchPoll(request.id);
      case 'fetch.read': return this.fetchRead(request);
      case 'fetch.release': return this.fetchRelease(request.id);
      case 'performance.now': return this.scheduler.now();
      case 'media.create': return this.createMediaQuery(request.query);
      case 'media.matches': return this.mediaQuery(request.id).matches;
      case 'media.add': return this.addMediaListener(request.id, request.listenerId);
      case 'media.remove': return this.removeGuestListener(Number(request.listenerId));
      case 'timer.set': return this.scheduleTimer(request.delay, !!request.repeat);
      case 'timer.clear': return this.clearTimer(request.id, 'timer');
      case 'frame.set': return this.scheduleFrame();
      case 'frame.clear': return this.clearTimer(request.id, 'frame');
      case 'computedStyle.get': return this.computedStyle(request.id, request.key);
      case 'console': return this.console(request);
      case 'mutation.create': return this.createObserver();
      case 'mutation.observe': return this.observe(request);
      case 'mutation.disconnect': return this.disconnectObserver(request.id);
      case 'mutation.take': return this.takeObserverRecords(request.id);
      case 'resize.observe': this.resizeObserverTargetCount++; this.engine.requestPaint(); return true;
      case 'resize.unobserve': this.resizeObserverTargetCount = Math.max(0, this.resizeObserverTargetCount - 1); return true;
      case 'resize.request': this.engine.requestPaint(); return true;
      case 'intersection.observe': this.intersectionObserverTargetCount++; this.engine.requestPaint(); return true;
      case 'intersection.unobserve': this.intersectionObserverTargetCount = Math.max(0, this.intersectionObserverTargetCount - 1); return true;
      case 'intersection.request': this.engine.requestPaint(); return true;
      case 'storage.length': return this.storage(request.kind).size;
      case 'storage.key': return [...this.storage(request.kind).keys()][Math.max(0, Number(request.index) || 0)] ?? null;
      case 'storage.get': return this.storage(request.kind).get(boundedString(request.key, 8192)) ?? null;
      case 'storage.set': return this.setStorage(request);
      case 'storage.remove': return this.removeStorage(request);
      case 'storage.clear': return this.clearStorage(request);
      default: throw new Error('Unsupported Android guest API operation');
    }
  }

  private documentGet(key: unknown): any {
    switch (key) {
      case 'documentElement': return this.value(this.engine.document.documentElement);
      case 'head': return this.value(this.engine.document.head);
      case 'body': return this.value(this.engine.document.body);
      case 'activeElement': return this.value(this.engine.document.activeElement);
      case 'currentScript': return this.value(this.engine.currentScript ?? null);
      case 'parentNode': case 'parentElement': case 'ownerDocument': return null;
      case 'childNodes': return this.value(this.liveCollectionValue(this.engine.document, 'childNodes', 'NodeList'));
      case 'children': return this.value(this.liveCollectionValue(this.engine.document, 'children', 'HTMLCollection'));
      case 'firstChild': return this.value(this.engine.document.firstChild);
      case 'lastChild': return this.value(this.engine.document.lastChild);
      case 'firstElementChild': return this.value(this.engine.document.documentElement);
      case 'lastElementChild': return this.value(this.engine.document.documentElement);
      case 'doctype': return this.value((this.engine.document as any).doctype ?? null);
      case 'childElementCount': return this.engine.document.children?.length ?? 0;
      case 'isConnected': return true;
      case 'title': return this.engine.document.title;
      case 'URL': case 'documentURI': return this.engine.currentUrl;
      case 'readyState': return this.engine.document.readyState;
      case 'compatMode': return this.engine.document.compatMode;
      case 'forms': case 'images': case 'scripts': case 'links': case 'anchors':
        return this.value(this.liveCollectionValue(this.engine.document, key, 'HTMLCollection'));
      case 'styleSheets': return { __auroraCssList: 'styleSheets' };
      case 'visibilityState': return this.documentVisibilityState;
      case 'hidden': return this.documentVisibilityState === 'hidden';
      case 'characterSet': case 'charset': return 'UTF-8';
      case 'referrer': return '';
      case 'nodeType': return this.engine.document.nodeType;
      case 'nodeName': return '#document';
      case 'defaultView': return { __auroraWindow: true };
      case '__auroraNodeId': return this.remember(this.engine.document);
      default: throw new Error(`Unsupported document property ${String(key)}`);
    }
  }

  private documentSet(key: unknown, raw: unknown): any {
    if (key === 'title') {
      const title = boundedString(this.decode(raw), 4096);
      this.engine.document.title = title;
      this.documentTitle = title;
      return true;
    }
    throw new Error('Unsupported document property write');
  }

  private rememberCssObject(value: any, kind: string, sheet: any, parentRule: any | null = null): number {
    if (!value || typeof value !== 'object') throw new Error('Invalid Aurora CSSOM object');
    let id = this.cssObjectIds.get(value);
    if (id !== undefined) return id;
    if (this.cssObjects.size >= 16_384) throw new Error('Android page exceeded its CSSOM bridge object limit');
    id = this.nextCssObjectId++;
    this.cssObjectIds.set(value, id);
    this.cssObjects.set(id, { kind, value, sheet, parentRule });
    return id;
  }

  private cssomListGet(request: Record<string, any>): number {
    const kind = request.kind;
    if (kind === 'styleSheets') return this.engine.styleSheets.length;
    const id = Number(request.id);
    const object = this.cssObjects.get(id);
    if (!Number.isSafeInteger(id) || !object) throw new Error('Unknown Aurora CSSOM collection');
    if (kind === 'rules' && object.kind === 'sheet') return Array.isArray(object.value.rules) ? object.value.rules.length : 0;
    if (kind === 'frames' && object.kind === 'keyframes') return Array.isArray(object.value.frames) ? object.value.frames.length : 0;
    throw new Error('Unsupported Aurora CSSOM collection');
  }

  private cssomMediaSheet(rawId: unknown): any {
    const id = Number(rawId);
    const object = this.cssObjects.get(id);
    if (!Number.isSafeInteger(id) || object?.kind !== 'sheet') throw new Error('Unknown Aurora CSSStyleSheet media list');
    return object;
  }

  private cssomMediaTokens(sheet: any): string[] {
    const source = String(sheet.mediaText ?? '').trim();
    return source ? source.split(',').map((medium: string) => medium.trim()).filter(Boolean) : [];
  }

  private cssomMediaGet(request: Record<string, any>): string | number {
    const sheet = this.cssomMediaSheet(request.id);
    const media = this.cssomMediaTokens(sheet.value);
    if (request.key === 'mediaText') return media.join(', ');
    if (request.key === 'length') return media.length;
    throw new Error('Unsupported Aurora MediaList property');
  }

  private cssomMediaItem(request: Record<string, any>): string | null {
    const sheet = this.cssomMediaSheet(request.id);
    const index = Number(request.index);
    if (!Number.isSafeInteger(index) || index < 0) return null;
    return this.cssomMediaTokens(sheet.value)[index] ?? null;
  }

  private cssomMediaSet(request: Record<string, any>): boolean {
    const sheet = this.cssomMediaSheet(request.id);
    const mediaText = boundedString(request.value, 4096).trim();
    return this.engine.setStyleSheetMedia(sheet.value, mediaText);
  }

  private cssomMediaCall(request: Record<string, any>): boolean {
    const sheet = this.cssomMediaSheet(request.id);
    const method = request.method;
    if (method !== 'appendMedium' && method !== 'deleteMedium') throw new Error('Unsupported Aurora MediaList method');
    const medium = boundedString(request.medium, 1024).trim();
    if (!medium) throw new TypeError('MediaList method requires a medium');
    const media = this.cssomMediaTokens(sheet.value);
    if (method === 'appendMedium') {
      if (!media.some(value => value.toLowerCase() === medium.toLowerCase())) media.push(medium);
    } else {
      const index = media.findIndex(value => value.toLowerCase() === medium.toLowerCase());
      if (index < 0) throw Object.assign(new Error('The medium is not in this MediaList'), { name: 'NotFoundError' });
      media.splice(index, 1);
    }
    return this.engine.setStyleSheetMedia(sheet.value, media.join(', '));
  }

  private cssomSheetReplaceStart(request: Record<string, any>): number {
    const id = Number(request.id);
    const sheetObject = this.cssObjects.get(id);
    if (!Number.isSafeInteger(id) || sheetObject?.kind !== 'sheet') {
      throw new Error('Invalid Aurora CSSStyleSheet replacement');
    }
    if (typeof request.cssText !== 'string') throw new TypeError('CSSStyleSheet.replace requires stylesheet text');
    const cssText = boundedString(request.cssText, MAX_STYLESHEET_TEXT_CHARS);
    if (typeof this.engine.replaceStyleSheetRulesAsync !== 'function') {
      throw new Error('Aurora asynchronous stylesheet replacement is unavailable');
    }
    const previousController = this.cssReplacementBySheet.get(sheetObject.value);
    if (previousController) {
      previousController.abort();
      for (const previous of this.cssReplacements.values()) {
        if (previous.controller !== previousController) continue;
        previous.state = 'rejected';
        previous.error = { message: 'Stylesheet replacement was superseded', name: 'AbortError' };
      }
    }
    if ([...this.cssReplacements.values()].filter(record => record.state === 'pending').length >= MAX_CSS_REPLACEMENTS) {
      throw Object.assign(new Error('Android pages are limited to 4 active stylesheet replacements'), { name: 'QuotaExceededError' });
    }
    if (this.cssReplacements.size >= MAX_CSS_REPLACEMENT_RECORDS) {
      throw Object.assign(new Error('Android stylesheet replacement record limit reached'), { name: 'QuotaExceededError' });
    }
    const taskId = this.nextCssReplacementId++;
    if (!Number.isSafeInteger(taskId) || taskId <= 0) throw new Error('Android stylesheet replacement identifiers are exhausted');
    const signal = { aborted: false };
    const controller: AndroidCssReplacementController = {
      signal,
      abort() { signal.aborted = true; },
    };
    const record: AndroidCssReplacementRecord = {
      controller, state: 'pending', stage: 'created', loaderCalls: 0, loaderResults: [],
    };
    this.cssReplacements.set(taskId, record);
    this.cssReplacementBySheet.set(sheetObject.value, controller);
    const options: { signal: AbortSignal; loadStylesheetText?: AndroidStylesheetTextLoader } = {
      signal: controller.signal as AbortSignal,
    };
    if (this.stylesheetTextLoader) {
      options.loadStylesheetText = async (url, context) => {
        record.loaderCalls++;
        record.stage = 'stylesheet-loader-entered';
        const result = await this.stylesheetTextLoader!(url, context);
        record.loaderResults.push({
          nullResult: result === null,
          length: result?.length ?? 0,
          containsImport: typeof result === 'string' && /^\s*@import\b/i.test(result),
        });
        if (record.loaderResults.length > 8) record.loaderResults.shift();
        record.stage = 'stylesheet-loader-settled';
        return result;
      };
    }
    const replacement = this.engine.replaceStyleSheetRulesAsync(sheetObject.value, cssText, options);
    record.stage = 'engine-promise-returned';
    void replacement.then((applied: boolean) => {
      if (record.state !== 'pending') return;
      if (!applied) throw Object.assign(new Error('Aurora stylesheet replacement was canceled or detached'), { name: 'AbortError' });
      record.state = 'fulfilled';
      record.stage = 'fulfilled';
    }).catch((error: any) => {
      if (record.state !== 'pending') return;
      record.state = 'rejected';
      record.stage = 'rejected';
      record.error = {
        message: String(error?.message ?? error).slice(0, 512),
        name: String(error?.name ?? 'Error').slice(0, 64),
      };
    }).finally(() => {
      if (this.cssReplacementBySheet.get(sheetObject.value) === controller) {
        this.cssReplacementBySheet.delete(sheetObject.value);
      }
    });
    return taskId;
  }

  private cssomSheetReplacePoll(rawId: unknown): { error: { message: string; name: string } } | { result: true } | null {
    const id = Number(rawId);
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Invalid Aurora stylesheet replacement identifier');
    const record = this.cssReplacements.get(id);
    if (!record) throw new Error('Aurora stylesheet replacement is unknown or expired');
    if (record.state === 'pending') return null;
    return record.state === 'rejected'
      ? { error: record.error ?? { message: 'Aurora stylesheet replacement failed', name: 'Error' } }
      : { result: true };
  }

  private cssomSheetReplaceRelease(rawId: unknown): boolean {
    const id = Number(rawId);
    const record = this.cssReplacements.get(id);
    if (!record) return false;
    if (record.state === 'pending') record.controller.abort();
    this.completedCssReplacementDiagnostics.push({
      state: record.state,
      stage: record.stage,
      loaderCalls: record.loaderCalls,
      loaderResults: record.loaderResults.slice(-8),
    });
    if (this.completedCssReplacementDiagnostics.length > 8) this.completedCssReplacementDiagnostics.shift();
    this.cssReplacements.delete(id);
    return true;
  }

  stylesheetReplacementDiagnostics(): Array<{
    state: string; stage: string; loaderCalls: number;
    loaderResults: Array<{ nullResult: boolean; length: number; containsImport: boolean }>;
  }> {
    const active = [...this.cssReplacements.values()].slice(-8).map(record => ({
      state: record.state,
      stage: record.stage,
      loaderCalls: record.loaderCalls,
      loaderResults: record.loaderResults.slice(-8),
    }));
    return [...this.completedCssReplacementDiagnostics, ...active].slice(-8);
  }

  private cssomSheetCall(request: Record<string, any>): number | undefined {
    const id = Number(request.id);
    const sheetObject = this.cssObjects.get(id);
    const method = request.method;
    const args = request.args;
    if (!Number.isSafeInteger(id) || sheetObject?.kind !== 'sheet' || !Array.isArray(args) || args.length > 2) {
      throw new Error('Invalid Aurora CSSStyleSheet operation');
    }
    const rules = sheetObject.value.rules;
    if (!Array.isArray(rules)) throw new Error('Aurora stylesheet has no mutable rule list');
    const toIndex = (value: unknown): number => {
      const numeric = Number(value);
      return Number.isFinite(numeric) ? Math.trunc(numeric) : 0;
    };
    if (method === 'replaceSync') {
      if (args.length !== 1 || typeof args[0] !== 'string') {
        throw new TypeError(`CSSStyleSheet.${String(method)} requires stylesheet text`);
      }
      const cssText = boundedString(args[0], MAX_STYLESHEET_TEXT_CHARS);
      if (parseStylesheet(cssText, sheetObject.value.url ?? null).rules.some((rule: any) => rule?.type === 'import')) {
        throw Object.assign(new Error('CSSStyleSheet.replaceSync cannot load @import rules; use replace()'), { name: 'NotSupportedError' });
      }
      if (!this.engine.replaceStyleSheetRules(sheetObject.value, cssText)) {
        throw new Error('Aurora stylesheet is no longer attached to the document');
      }
      return undefined;
    }
    if (method === 'deleteRule') {
      if (args.length > 1) throw new TypeError('CSSStyleSheet.deleteRule accepts at most one index');
      const index = args.length ? toIndex(args[0]) : 0;
      if (index < 0 || index >= rules.length) {
        throw Object.assign(new Error('CSS rule index is outside the stylesheet'), { name: 'IndexSizeError' });
      }
      rules.splice(index, 1);
      this.engine.invalidate('style');
      return undefined;
    }
    if (method !== 'insertRule') throw new Error('Unsupported Aurora CSSStyleSheet operation');
    if (args.length < 1) throw new TypeError('CSSStyleSheet.insertRule requires rule text');
    const source = boundedString(args[0]);
    const index = args.length > 1 ? toIndex(args[1]) : 0;
    if (index < 0 || index > rules.length) {
      throw Object.assign(new Error('CSS rule index is outside the stylesheet'), { name: 'IndexSizeError' });
    }
    let prelude = source.trim();
    while (prelude.startsWith('/*')) {
      const commentEnd = prelude.indexOf('*/', 2);
      if (commentEnd < 0) break;
      prelude = prelude.slice(commentEnd + 2).trimStart();
    }
    const keyframesRule = /^@keyframes\b/i.test(prelude);
    if (prelude.startsWith('@') && !keyframesRule) {
      throw Object.assign(new Error('Android Aurora cannot insert grouped or imported CSS rules'), { name: 'NotSupportedError' });
    }
    const parsed = parseStylesheet(source, sheetObject.value.url ?? null);
    if (parsed.rules.length !== 1) {
      throw Object.assign(new Error('CSSStyleSheet.insertRule requires exactly one valid rule'), { name: 'SyntaxError' });
    }
    const rule: any = parsed.rules[0];
    const styleRule = typeof rule.selectorText === 'string';
    const parsedKeyframes = Array.isArray(rule.frames);
    if ((!styleRule && !parsedKeyframes) || keyframesRule !== parsedKeyframes) {
      throw Object.assign(new Error('Android Aurora supports inserted style and @keyframes rules only'), { name: 'NotSupportedError' });
    }
    if (styleRule && (rule.media || rule.container || rule.layerName || rule.startingStyle || rule.scopes?.length)) {
      throw Object.assign(new Error('Android Aurora cannot insert flattened conditional CSS rules'), { name: 'NotSupportedError' });
    }
    rules.splice(index, 0, rule);
    this.engine.invalidate('style');
    return index;
  }

  private cssomListItem(request: Record<string, any>): any {
    const kind = request.kind;
    const index = Number(request.index);
    if (!Number.isSafeInteger(index) || index < 0) return null;
    if (kind === 'styleSheets') {
      const sheet = this.engine.styleSheets[index];
      if (!sheet) return null;
      return { __auroraCssSheet: this.rememberCssObject(sheet, 'sheet', sheet) };
    }
    const owner = this.cssObjects.get(Number(request.id));
    if (!owner) throw new Error('Unknown Aurora CSSOM collection');
    if (kind === 'rules' && owner.kind === 'sheet') {
      const rule = owner.value.rules?.[index];
      return rule ? this.cssRuleValue(rule, owner.value) : null;
    }
    if (kind === 'frames' && owner.kind === 'keyframes') {
      const frame = owner.value.frames?.[index];
      return frame ? { __auroraCssRule: this.rememberCssObject(frame, 'keyframe', owner.sheet, owner.value), kind: 'keyframe' } : null;
    }
    throw new Error('Unsupported Aurora CSSOM collection');
  }

  private cssRuleKind(rule: any): string {
    if (typeof rule?.selectorText === 'string') return 'style';
    if (Array.isArray(rule?.frames)) return 'keyframes';
    if (rule?.type === 'import') return 'import';
    if (typeof rule?.family === 'string') return 'fontFace';
    return 'unknown';
  }

  private cssRuleValue(rule: any, sheet: any): any {
    const kind = this.cssRuleKind(rule);
    return { __auroraCssRule: this.rememberCssObject(rule, kind, sheet), kind };
  }

  private cssRuleType(kind: string): number {
    return ({ style: 1, import: 3, fontFace: 5, keyframes: 7, keyframe: 8 } as Record<string, number>)[kind] ?? 0;
  }

  private cssomObjectGet(request: Record<string, any>): any {
    const id = Number(request.id), key = request.key;
    const object = this.cssObjects.get(id);
    if (!Number.isSafeInteger(id) || !object || typeof key !== 'string') throw new Error('Unknown Aurora CSSOM object');
    const { kind, value, sheet, parentRule } = object;
    if (kind === 'sheet') {
      if (key === 'type') return 'text/css';
      if (key === 'href') return value.url ?? null;
      if (key === 'media') return { __auroraCssMediaList: id };
      if (key === 'ownerNode') return value.ownerNode
        ? { __auroraNode: this.remember(value.ownerNode) } : null;
      if (key === 'title') return value.ownerNode?.getAttribute?.('title') ?? '';
      if (key === 'disabled') return Boolean(value.disabled);
      if (key === 'cssRules' || key === 'rules') return null;
      throw new Error('Unsupported Aurora CSSStyleSheet property');
    }
    if (key === 'type') return this.cssRuleType(kind);
    if (key === 'parentStyleSheet') return sheet ? { __auroraCssSheet: this.rememberCssObject(sheet, 'sheet', sheet) } : null;
    if (key === 'parentRule') return parentRule
      ? { __auroraCssRule: this.rememberCssObject(parentRule, 'keyframes', sheet), kind: 'keyframes' } : null;
    if (key === 'selectorText' && kind === 'style') return value.selectorText;
    if (key === 'href' && kind === 'import') return value.url;
    if (key === 'name') return value.name ?? value.family ?? '';
    if (key === 'keyText' && kind === 'keyframe') return `${Number(value.offset) * 100}%`;
    if (key === 'cssText') return this.cssRuleText(value, kind);
    throw new Error('Unsupported Aurora CSSRule property');
  }

  private cssomObjectSet(request: Record<string, any>): boolean {
    const id = Number(request.id);
    const key = request.key;
    const object = this.cssObjects.get(id);
    if (!Number.isSafeInteger(id) || !object || typeof key !== 'string') throw new Error('Unknown Aurora CSSOM object');
    if (key === 'disabled' && object.kind === 'sheet') {
      return this.engine.setStyleSheetDisabled(object.value, Boolean(request.value));
    }
    const source = boundedString(request.value, 4096).trim();
    if (key === 'selectorText' && object.kind === 'style') {
      if (!source || !parseSelectorList(source)) {
        throw Object.assign(new SyntaxError('CSSStyleRule.selectorText must be one valid selector list'), { name: 'SyntaxError' });
      }
      if (object.value.selectorText !== source) {
        object.value.selectorText = source;
        this.engine.invalidate('style');
      }
      return true;
    }
    if (key === 'keyText' && object.kind === 'keyframe') {
      const offsets = this.keyframeOffsets(source);
      if (offsets.length !== 1 || source.includes(',')) {
        throw Object.assign(new SyntaxError('Android Aurora keyframe keyText accepts one from/to/percentage selector'), { name: 'SyntaxError' });
      }
      if (Number(object.value.offset) !== offsets[0]) {
        object.value.offset = offsets[0];
        this.engine.invalidate('style');
      }
      return true;
    }
    throw new Error('Unsupported Aurora CSSRule property write');
  }

  private keyframeOffsets(rawSelector: unknown): number[] {
    const source = boundedString(rawSelector, 256).toLowerCase();
    const offsets: number[] = [];
    for (const rawPart of source.split(',')) {
      const part = rawPart.trim();
      if (part === 'from') offsets.push(0);
      else if (part === 'to') offsets.push(1);
      else if (/^[-+]?(?:\d+\.?\d*|\.\d+)%$/.test(part)) {
        const percentage = Number(part.slice(0, -1));
        if (!Number.isFinite(percentage) || percentage < 0 || percentage > 100) return [];
        offsets.push(percentage / 100);
      } else {
        return [];
      }
    }
    return offsets.length > 0 ? [...new Set(offsets)] : [];
  }

  private cssomKeyframesCall(request: Record<string, any>): any {
    const id = Number(request.id);
    const object = this.cssObjects.get(id);
    const args = request.args;
    const method = request.method;
    if (!Number.isSafeInteger(id) || object?.kind !== 'keyframes' || !Array.isArray(args)) {
      throw new Error('Invalid Aurora CSSKeyframesRule operation');
    }
    if (args.length === 0) throw new TypeError(`CSSKeyframesRule.${String(method)} requires a keyframe rule or key`);
    const frames = object.value.frames;
    if (!Array.isArray(frames)) throw new Error('Aurora keyframes rule has no mutable frame list');
    if (method === 'appendRule') {
      const source = boundedString(args[0]);
      const parsed = parseStylesheet(`@keyframes __aurora-keyframes-probe { ${source} }`, object.sheet?.url ?? null);
      const parsedRule: any = parsed.rules[0];
      if (parsed.rules.length !== 1 || !Array.isArray(parsedRule?.frames) || parsedRule.frames.length === 0
          || parsedRule.frames.some((frame: any) => !Number.isFinite(frame.offset) || frame.offset < 0 || frame.offset > 1)) {
        throw Object.assign(new SyntaxError('CSSKeyframesRule.appendRule expects one valid keyframe rule'), { name: 'SyntaxError' });
      }
      frames.push(...parsedRule.frames);
      this.engine.invalidate('style');
      return undefined;
    }
    const offsets = this.keyframeOffsets(args[0]);
    if (method === 'findRule') {
      if (offsets.length === 0) return null;
      const frame = frames.find((candidate: any) => offsets.includes(Number(candidate.offset)));
      return frame ? { __auroraCssRule: this.rememberCssObject(frame, 'keyframe', object.sheet, object.value), kind: 'keyframe' } : null;
    }
    if (method === 'deleteRule') {
      if (offsets.length === 0) return undefined;
      const remove = new Set(offsets);
      const remaining = frames.filter((candidate: any) => !remove.has(Number(candidate.offset)));
      if (remaining.length !== frames.length) {
        frames.splice(0, frames.length, ...remaining);
        this.engine.invalidate('style');
      }
      return undefined;
    }
    throw new Error('Unsupported Aurora CSSKeyframesRule operation');
  }

  private cssRuleText(rule: any, kind: string): string {
    const declarationsText = (declarations: any[]) => declarations.map(decl =>
      `${String(decl.prop)}: ${String(decl.value)}${decl.important ? ' !important' : ''};`).join(' ');
    let cssText: string;
    if (kind === 'style') cssText = `${rule.selectorText} { ${declarationsText(rule.declarations ?? [])} }`;
    else if (kind === 'keyframe') cssText = `${Number(rule.offset) * 100}% { ${declarationsText(rule.declarations ?? [])} }`;
    else if (kind === 'keyframes') cssText = `@keyframes ${String(rule.name)} { ${rule.frames.map((frame: any) => `${Number(frame.offset) * 100}% { ${declarationsText(frame.declarations ?? [])} }`).join(' ')} }`;
    else if (kind === 'import') cssText = `@import url("${String(rule.url)}");`;
    else if (kind === 'fontFace') cssText = `@font-face { font-family: ${String(rule.family)}; src: ${String(rule.src)}; }`;
    else cssText = `@${String(rule.type ?? 'unknown')} ${String(rule.name ?? '')};`;
    if (cssText.length > MAX_DOM_STRING_CHARS) throw new Error('Aurora CSS rule text exceeds the Android bridge string limit');
    return cssText;
  }

  private cssRuleDeclarations(value: any, kind: string): any[] {
    if (Array.isArray(value?.declarations)) return value.declarations;
    if (kind === 'fontFace') {
      return ['family', 'src', 'weight', 'style', 'stretch', 'display', 'unicodeRange', 'variant', 'featureSettings', 'variationSettings']
        .filter(key => value?.[key] !== undefined && value?.[key] !== null && value[key] !== '')
        .map(key => ({ prop: key === 'family' ? 'font-family' : key === 'weight' ? 'font-weight' : key === 'style' ? 'font-style' : key === 'stretch' ? 'font-stretch' : key.replace(/[A-Z]/g, char => `-${char.toLowerCase()}`), value: String(value[key]), important: false }));
    }
    return [];
  }

  private cssomRuleStyleGet(request: Record<string, any>): any {
    const id = Number(request.id), key = request.key;
    const object = this.cssObjects.get(id);
    if (!Number.isSafeInteger(id) || !object || !['style', 'fontFace', 'keyframe'].includes(object.kind)) throw new Error('Unknown Aurora CSS declaration object');
    const declarations = this.cssRuleDeclarations(object.value, object.kind);
    if (key === 'length') return declarations.length;
    if (key === 'cssText') return declarations.map((decl: any) =>
      `${String(decl.prop)}: ${String(decl.value)}${decl.important ? ' !important' : ''};`).join(' ');
    if (key === 'names') return declarations.map((decl: any) => String(decl.prop).slice(0, 256));
    throw new Error('Unsupported Aurora CSS declaration property');
  }

  private cssomRuleStyleCall(request: Record<string, any>): any {
    const id = Number(request.id), method = request.method;
    const object = this.cssObjects.get(id);
    if (!Number.isSafeInteger(id) || !object || !['style', 'fontFace', 'keyframe'].includes(object.kind) ||
        !Array.isArray(request.args) || request.args.length > 3) throw new Error('Unknown Aurora CSS declaration object');
    const declarations: any[] = this.cssRuleDeclarations(object.value, object.kind);
    const arg = request.args[0];
    if (method === 'item') return declarations[Math.max(0, Math.trunc(Number(arg) || 0))]?.prop ?? '';
    if (method === 'getPropertyValue' || method === 'getPropertyPriority') {
      const name = boundedString(arg, 256).trim().toLowerCase();
      let declaration: any;
      for (let index = declarations.length - 1; index >= 0; index--) {
        if (String(declarations[index].prop).toLowerCase() === name) { declaration = declarations[index]; break; }
      }
      return method === 'getPropertyPriority' ? declaration?.important ? 'important' : '' : String(declaration?.value ?? '');
    }
    if (method === 'setCssText') {
      if (!['style', 'keyframe'].includes(object.kind)) {
        throw Object.assign(new Error('Android Aurora keeps @font-face declarations read-only'), { name: 'NoModificationAllowedError' });
      }
      const source = boundedString(arg, MAX_DOM_STRING_CHARS);
      let nextDeclarations: any[] = [];
      if (source.trim()) {
        const parsed = parseStylesheet(`.aurora-cssom-probe { ${source} }`, object.sheet?.url ?? null);
        if (parsed.rules.length > 1) return undefined;
        const candidate: any = parsed.rules[0];
        nextDeclarations = (candidate?.declarations ?? []).filter((declaration: any) =>
          supportsEngineDeclaration(String(declaration.prop), String(declaration.value)));
      }
      object.value.declarations = nextDeclarations;
      this.engine.invalidate('style');
      return undefined;
    }
    if (method === 'setProperty' || method === 'removeProperty') {
      if (!['style', 'keyframe'].includes(object.kind)) {
        throw Object.assign(new Error('Android Aurora keeps @font-face declarations read-only'), { name: 'NoModificationAllowedError' });
      }
      const name = boundedString(arg, 256).trim().toLowerCase();
      if (!name) return method === 'removeProperty' ? '' : undefined;
      const ruleDeclarations: any[] = Array.isArray(object.value.declarations) ? object.value.declarations : [];
      const existingIndex = ruleDeclarations.findIndex(item => String(item.prop).toLowerCase() === name);
      if (method === 'removeProperty') {
        let existing: any;
        for (let index = ruleDeclarations.length - 1; index >= 0; index--) {
          if (String(ruleDeclarations[index].prop).toLowerCase() === name) { existing = ruleDeclarations[index]; break; }
        }
        object.value.declarations = ruleDeclarations.filter(item => String(item.prop).toLowerCase() !== name);
        if (existing) this.engine.invalidate('style');
        return String(existing?.value ?? '').replace(/\s*!\s*important\s*$/i, '');
      }
      const value = boundedString(request.args[1] ?? '', MAX_DOM_STRING_CHARS).trim();
      const priority = boundedString(request.args[2] ?? '', 64).trim().toLowerCase();
      if (priority && priority !== 'important') return undefined;
      if (!value) {
        object.value.declarations = ruleDeclarations.filter(item => String(item.prop).toLowerCase() !== name);
        if (existingIndex >= 0) this.engine.invalidate('style');
        return undefined;
      }
      if (!supportsEngineDeclaration(name, value)) return undefined;
      const parsed = parseStylesheet(`.aurora-cssom-probe { ${name}: ${value}${priority ? ' !important' : ''}; }`,
        object.sheet?.url ?? null);
      if (parsed.rules.length !== 1) return undefined;
      const parsedDeclarations: any[] = (parsed.rules[0] as any)?.declarations ?? [];
      if (parsedDeclarations.length !== 1 || String(parsedDeclarations[0].prop).toLowerCase() !== name) return undefined;
      const nextDeclarations = ruleDeclarations.filter(item => String(item.prop).toLowerCase() !== name);
      const insertionIndex = existingIndex < 0 ? nextDeclarations.length : Math.min(existingIndex, nextDeclarations.length);
      nextDeclarations.splice(insertionIndex, 0, parsedDeclarations[0]);
      object.value.declarations = nextDeclarations;
      this.engine.invalidate('style');
      return undefined;
    }
    throw new Error('Unsupported Aurora CSS declaration method');
  }

  private documentCall(method: unknown, rawArgs: unknown): any {
    if (!Array.isArray(rawArgs) || rawArgs.length > 4) throw new Error('Invalid document method arguments');
    const args = rawArgs.map(value => this.decode(value));
    const doc: any = this.engine.document;
    const allowed = new Set(['createElement', 'createElementNS', 'createTextNode', 'createComment', 'createDocumentFragment', 'getElementById', 'querySelector', 'querySelectorAll', 'getElementsByTagName', 'getElementsByClassName', 'getElementsByName', 'elementFromPoint', 'elementsFromPoint', 'write', 'writeln']);
    if (typeof method !== 'string' || !allowed.has(method)) throw new Error('Unsupported document method');
    if (method === 'createElement' || method === 'createTextNode' || method === 'createComment') args[0] = boundedString(args[0]);
    if (method === 'write' || method === 'writeln') {
      const markup = boundedString(args.map(value => String(value ?? '')).join(''), MAX_DOM_STRING_CHARS);
      this.engine.document.body?.insertAdjacentHTML('beforeend', markup + (method === 'writeln' ? '\n' : ''));
      this.engine.invalidate('dom');
      return undefined;
    }
    if (method === 'createElementNS') args[1] = boundedString(args[1], 1024);
    if (['getElementById', 'querySelector', 'querySelectorAll', 'getElementsByTagName', 'getElementsByClassName', 'getElementsByName'].includes(method)) args[0] = boundedString(args[0], 8192);
    const result = method === 'getElementsByName'
      ? [...doc.descendants()].filter((node: any) => node.nodeType === 1 && node.getAttribute('name') === args[0])
      : doc[method](...args);
    if (Array.isArray(result) && result.length > MAX_QUERY_RESULTS) throw new Error('Guest DOM query exceeded the Android result limit');
    if (['getElementsByTagName', 'getElementsByClassName', 'getElementsByName'].includes(String(method))) {
      return this.value(this.liveCollectionValue(doc, String(method), 'HTMLCollection', String(args[0] ?? '')));
    }
    const collectionKind = method === 'querySelectorAll' || method === 'elementsFromPoint'
      ? 'NodeList' : null;
    return this.value(collectionKind && Array.isArray(result)
      ? this.collectionValue(result, collectionKind) : result);
  }

  private nodeGet(id: unknown, key: unknown): any {
    const node = this.node(id);
    if (node.tagName === 'select' && key === 'selectedIndex') {
      return node.querySelectorAll('option').findIndex((option: any) => !!option.selected);
    }
    if (node.tagName === 'option' && key === 'index') {
      return node.parentElement?.tagName === 'select'
        ? node.parentElement.querySelectorAll('option').indexOf(node) : -1;
    }
    if (node.nodeType === 9 && typeof key === 'string') {
      if (['documentElement', 'head', 'body', 'doctype', 'title', 'compatMode'].includes(key)) return this.value(node[key]);
      if (key === 'URL' || key === 'documentURI') return 'about:blank';
      if (key === 'contentType') return 'text/html';
      if (key === 'readyState') return 'complete';
      if (key === 'defaultView' || key === 'activeElement') return null;
      if (key === 'styleSheets') return [];
    }
    if (key === 'media' && (node.tagName === 'style' || node.tagName === 'link')) return node.getAttribute('media') ?? '';
    if (node.tagName === 'canvas' && (key === 'width' || key === 'height')) {
      return this.canvasDimension(node, key);
    }
    const props = new Set(['nodeType', 'nodeName', 'tagName', 'localName', 'prefix', 'namespaceURI', 'documentElement', 'head', 'body', 'doctype', 'compatMode', 'contentType', 'URL', 'documentURI', 'defaultView', 'activeElement', 'styleSheets', 'readyState', 'id', 'className', 'textContent', 'innerText', 'innerHTML', 'outerHTML', 'data', 'nodeValue', 'wholeText', 'length', 'value', 'defaultValue', 'type', 'name', 'href', 'src', 'alt', 'title', 'target', 'rel', 'disabled', 'readOnly', 'required', 'checked', 'defaultChecked', 'indeterminate', 'selected', 'defaultSelected', 'selectedIndex', 'index', 'multiple', 'hidden', 'open', 'returnValue', 'width', 'height', 'complete', 'naturalWidth', 'naturalHeight', 'currentSrc', 'placeholder', 'maxLength', 'tabIndex', 'parentNode', 'parentElement', 'firstChild', 'lastChild', 'nextSibling', 'previousSibling', 'firstElementChild', 'lastElementChild', 'nextElementSibling', 'previousElementSibling', 'childNodes', 'children', 'childElementCount', 'isConnected', 'ownerDocument', 'attributes', 'valueAsNumber', 'valueAsDate', 'selectionStart', 'selectionEnd', 'form', 'validity', 'offsetParent', 'elements', 'options', 'selectedOptions', 'scrollTop', 'scrollLeft', 'clientWidth', 'clientHeight', 'offsetWidth', 'offsetHeight', 'scrollWidth', 'scrollHeight']);
    if (typeof key !== 'string') throw new Error(`Unsupported Aurora node property: ${String(key)}`);
    if (key === 'sheet' && (node.tagName === 'style' || node.tagName === 'link')) {
      const sheet = this.engine.styleSheets.find((candidate: any) => candidate.ownerNode === node);
      return sheet ? { __auroraCssSheet: this.rememberCssObject(sheet, 'sheet', sheet) } : null;
    }
    if (!props.has(key)) throw new Error(`Unsupported Aurora node property: ${String(key)}`);
    if (node.nodeType === 9 && (key === 'nodeValue' || key === 'textContent')) return null;
    if (key === 'childNodes') return this.value(this.liveCollectionValue(node, 'childNodes', 'NodeList'));
    if (key === 'children') return this.value(this.liveCollectionValue(node, 'children', 'HTMLCollection'));
    if (key === 'elements' && node.tagName === 'form') return this.value(this.liveCollectionValue(node, 'elements', 'HTMLCollection'));
    if (key === 'options' && node.tagName === 'select') return this.value(this.liveCollectionValue(node, 'options', 'HTMLCollection'));
    if (key === 'selectedOptions' && node.tagName === 'select') return this.value(this.liveCollectionValue(node, 'selectedOptions', 'HTMLCollection'));
    if (key === 'innerText') return this.innerText(node);
    if (key === 'ownerDocument') return node.nodeType === 9
      ? null : { __auroraNode: this.remember(node.ownerDocument ?? this.engine.document) };
    if (node.tagName === 'dialog' && key === 'open') return node.hasAttribute('open');
    if (node.tagName === 'dialog' && key === 'returnValue') return String(node._state.returnValue ?? '');
    if (node.tagName === 'img') {
      const rawSrc = node.getAttribute('src') ?? '';
      if (key === 'src') return rawSrc ? resolveAndroidResourceUrl(rawSrc, this.engine.currentUrl) : '';
      if (key === 'currentSrc') return node._loadedImage?.src ?? '';
      if (key === 'complete') return !!node._androidImageComplete || !rawSrc;
      if (key === 'naturalWidth') return Number(node._loadedImage?.naturalWidth ?? node.naturalWidth ?? 0);
      if (key === 'naturalHeight') return Number(node._loadedImage?.naturalHeight ?? node.naturalHeight ?? 0);
      if (key === 'width') return Number(node.getAttribute('width') ?? node.naturalWidth ?? 0);
      if (key === 'height') return Number(node.getAttribute('height') ?? node.naturalHeight ?? 0);
    }
    if (node.tagName === 'a' && key === 'href') {
      const rawHref = node.getAttribute('href') ?? '';
      return rawHref ? resolveAndroidResourceUrl(rawHref, this.engine.currentUrl) : '';
    }
    if (key === 'attributes') return [...(node.getAttributeNames?.() ?? [])].slice(0, MAX_QUERY_RESULTS).map((name: string) => ({ name, value: node.getAttribute(name) }));
    const box = node._primaryBox;
    if (key === 'scrollTop' || key === 'scrollLeft') {
      if (node === this.engine.document.documentElement || node === this.engine.document.body) {
        return key === 'scrollTop' ? this.engine.rootScroll.y : this.engine.rootScroll.x;
      }
      return Number(box?.scroll?.[key === 'scrollTop' ? 'y' : 'x'] ?? node[key === 'scrollTop' ? '_scrollY' : '_scrollX'] ?? 0);
    }
    if (key === 'clientWidth') return Number(box?.paddingBoxW ?? 0);
    if (key === 'clientHeight') return Number(box?.paddingBoxH ?? 0);
    if (key === 'offsetWidth') return Number(box?.width ?? 0);
    if (key === 'offsetHeight') return Number(box?.height ?? 0);
    if (key === 'scrollWidth') return Number(box?.scroll?.contentW ?? box?.width ?? 0);
    if (key === 'scrollHeight') return Number(box?.scroll?.contentH ?? box?.height ?? 0);
    if (key === 'selectionStart') return Math.max(0, Math.min(String(node.value ?? '').length, Number(node._selectionStart ?? node._caret ?? 0)));
    if (key === 'selectionEnd') return Math.max(0, Math.min(String(node.value ?? '').length, Number(node._selectionEnd ?? node._caret ?? 0)));
    if (key === 'valueAsNumber') {
      const value = String(node.value ?? '');
      return value.trim() === '' ? null : Number(value);
    }
    if (key === 'validity') return { valid: typeof node.checkValidity === 'function' ? node.checkValidity() : true };
    if (key === 'offsetParent') {
      this.engine.flushLayout?.();
      if (!box || box.display === 'none' || node.tagName === 'body' || node.tagName === 'html' || box.positioned === 'fixed') return null;
      let ancestor = node.parentElement;
      while (ancestor && ancestor.tagName !== 'body' && ancestor.tagName !== 'html') {
        const ancestorBox = ancestor._primaryBox;
        const position = ancestor._computedStyle?.get('position') ?? ancestorBox?.positioned ?? 'static';
        const display = ancestor._computedStyle?.get('display') ?? ancestorBox?.display ?? '';
        if (position !== 'static' || ['table-cell', 'table-caption'].includes(display)) return { __auroraNode: this.remember(ancestor) };
        ancestor = ancestor.parentElement;
      }
      return { __auroraNode: this.remember(this.engine.document.body) };
    }
    const value = node[key];
    return this.value(value);
  }

  private nodeHas(id: unknown, key: unknown): boolean {
    const node = this.node(id);
    if (typeof key !== 'string' || key.length > 128) return false;
    if (node.nodeType === 9 && ['documentElement', 'head', 'body', 'doctype', 'compatMode', 'contentType', 'URL', 'documentURI', 'defaultView', 'activeElement', 'styleSheets', 'readyState', 'title', 'getElementById', 'createElement', 'createElementNS', 'createTextNode', 'createComment', 'createDocumentFragment', 'getElementsByName'].includes(key)) return true;
    if (key === 'sheet') return node.nodeType === 1 && (node.tagName === 'style' || node.tagName === 'link');
    if (key === 'media') return node.nodeType === 1 && (node.tagName === 'style' || node.tagName === 'link');
    if (key === 'data' || key === 'length') return node.nodeType === 3 || node.nodeType === 8;
    if (key === 'wholeText') return node.nodeType === 3;
    if (CHARACTER_DATA_METHOD_NAMES.has(key)) return node.nodeType === 3 || node.nodeType === 8;
    if (key === 'splitText') return node.nodeType === 3;
    return new Set(['nodeType', 'nodeName', 'tagName', 'localName', 'prefix', 'namespaceURI', 'id', 'className', 'textContent', 'innerText', 'innerHTML', 'outerHTML', 'data', 'nodeValue', 'wholeText', 'length', 'value', 'defaultValue', 'type', 'name', 'href', 'src', 'alt', 'title', 'target', 'rel', 'disabled', 'readOnly', 'required', 'checked', 'defaultChecked', 'indeterminate', 'selected', 'defaultSelected', 'selectedIndex', 'index', 'multiple', 'hidden', 'open', 'returnValue', 'width', 'height', 'complete', 'naturalWidth', 'naturalHeight', 'currentSrc', 'placeholder', 'maxLength', 'tabIndex', 'parentNode', 'parentElement', 'firstChild', 'lastChild', 'nextSibling', 'previousSibling', 'firstElementChild', 'lastElementChild', 'nextElementSibling', 'previousElementSibling', 'childNodes', 'children', 'childElementCount', 'isConnected', 'ownerDocument', 'attributes', 'valueAsNumber', 'valueAsDate', 'selectionStart', 'selectionEnd', 'form', 'validity', 'offsetParent', 'elements', 'options', 'selectedOptions', 'scrollTop', 'scrollLeft', 'clientWidth', 'clientHeight', 'offsetWidth', 'offsetHeight', 'scrollWidth', 'scrollHeight', 'style', 'classList', 'dataset']).has(key) || key.startsWith('on');
  }

  private nodeSet(id: unknown, key: unknown, rawValue: unknown): boolean {
    const node = this.node(id);
    if (typeof key !== 'string') throw new Error('Invalid Aurora node property');
    if (key === 'media' && (node.tagName === 'style' || node.tagName === 'link')) {
      const media = boundedString(this.decode(rawValue), 4096).trim();
      if (media) node.setAttribute('media', media);
      else node.removeAttribute('media');
      const sheet = this.engine.styleSheets.find((candidate: any) => candidate.ownerNode === node);
      if (sheet) this.engine.setStyleSheetMedia(sheet, media);
      return true;
    }
    const writable = new Set(['id', 'className', 'textContent', 'innerText', 'innerHTML', 'data', 'nodeValue', 'value', 'defaultValue', 'valueAsNumber', 'type', 'name', 'href', 'src', 'alt', 'title', 'target', 'rel', 'disabled', 'readOnly', 'required', 'checked', 'defaultChecked', 'indeterminate', 'selected', 'defaultSelected', 'selectedIndex', 'multiple', 'hidden', 'open', 'returnValue', 'width', 'height', 'placeholder', 'maxLength', 'tabIndex', 'scrollTop', 'scrollLeft', 'selectionStart', 'selectionEnd']);
    if (!writable.has(key)) throw new Error('Unsupported Aurora node property write');
    if (node.nodeType === 9 && (key === 'nodeValue' || key === 'textContent')) return true;
    let value = this.decode(rawValue);
    if (key === 'textContent' || key === 'innerText' || key === 'innerHTML') value = boundedString(value);
    if (key === 'data' && node.nodeType !== 3 && node.nodeType !== 8) throw new TypeError('data is only available on CharacterData nodes');
    if (key === 'data' || key === 'nodeValue') value = value == null ? null : boundedString(value);
    if (key === 'id' || key === 'className' || key === 'type' || key === 'name' || key === 'href' || key === 'src' || key === 'alt' || key === 'title' || key === 'target' || key === 'rel' || key === 'placeholder') value = boundedString(value, 8192);
    if (key === 'defaultValue') value = boundedString(value, 65_536);
    if (['disabled', 'readOnly', 'required', 'checked', 'defaultChecked', 'indeterminate', 'selected', 'defaultSelected', 'multiple', 'hidden', 'open'].includes(key)) value = !!value;
    if (node.tagName === 'dialog' && key === 'open') {
      if (value) node.setAttribute('open', '');
      else node.removeAttribute('open');
      node._state.modal = false;
      this.engine.invalidate('style');
      return true;
    }
    if (node.tagName === 'dialog' && key === 'returnValue') {
      node._state.returnValue = boundedString(value, 4096);
      return true;
    }
    if (node.tagName === 'canvas' && (key === 'width' || key === 'height')) {
      const numeric = Number(value);
      if (!Number.isFinite(numeric) || numeric < 0 || numeric > 16_384) throw new RangeError('Android canvas dimensions must be between 0 and 16384 pixels');
      node.setAttribute(key, String(Math.floor(numeric)));
      if (node._androidCanvasRecorder instanceof CanvasRecorder) node._androidCanvasRecorder.canvas[key] = Math.floor(numeric);
      return true;
    }
    if (key === 'src' || key === 'href' || key === 'alt' || key === 'title' || key === 'target' || key === 'rel') {
      const attribute = key.toLowerCase();
      node.setAttribute(attribute, String(value));
      if (node.tagName === 'img' && key === 'src') this.loadDynamicImage(node, String(value));
      return true;
    }
    if (node.tagName === 'img' && (key === 'width' || key === 'height')) {
      const numeric = Number(value);
      if (!Number.isFinite(numeric) || numeric < 0 || numeric > 16_384) throw new RangeError('Android image dimensions must be between 0 and 16384 pixels');
      node.setAttribute(key, String(Math.floor(numeric)));
      node[key] = Math.floor(numeric);
      return true;
    }
    if (key === 'valueAsNumber') value = Number.isFinite(Number(value)) ? String(Number(value)) : '';
    if (key === 'selectedIndex' && node.tagName === 'select') {
      const options = node.querySelectorAll('option');
      const selectedIndex = Math.trunc(Number(value));
      for (let index = 0; index < options.length; index++) options[index].selected = index === selectedIndex;
      node._value = null;
      return true;
    }
    if (key === 'innerText') { node.textContent = String(value); return true; }
    if (key === 'selectionStart' || key === 'selectionEnd') {
      const selection = Math.max(0, Math.min(String(node.value ?? '').length, Math.trunc(Number(value) || 0)));
      if (key === 'selectionStart') node._selectionStart = Math.min(selection, Number(node._selectionEnd ?? selection));
      else node._selectionEnd = Math.max(selection, Number(node._selectionStart ?? 0));
      node._caret = Number(node._selectionEnd ?? selection);
      return true;
    }
    if (key === 'scrollTop' || key === 'scrollLeft') {
      const box = node._primaryBox;
      const numeric = Number.isFinite(Number(value)) ? Number(value) : 0;
      if (node === this.engine.document.documentElement || node === this.engine.document.body) {
        this.engine.setRootScroll(key === 'scrollLeft' ? numeric : this.engine.rootScroll.x,
          key === 'scrollTop' ? numeric : this.engine.rootScroll.y);
      } else if (box?.scroll) {
        this.engine.setElementScroll(node, key === 'scrollLeft' ? numeric : box.scroll.x,
          key === 'scrollTop' ? numeric : box.scroll.y);
      } else {
        node[key === 'scrollTop' ? '_scrollY' : '_scrollX'] = numeric;
      }
      return true;
    }
    node[key] = value;
    return true;
  }

  private domRect(source: { left: number; top: number; width: number; height: number }): Record<string, number> {
    return {
      left: source.left, top: source.top, width: source.width, height: source.height,
      right: source.left + source.width, bottom: source.top + source.height,
      x: source.left, y: source.top,
    };
  }

  /**
   * Mirrors Aurora's inline-fragment geometry for the page-facing DOM API.
   * Inline elements can occupy several lines, so their client rect list must
   * preserve one rectangle per rendered line instead of exposing the first
   * layout box only.
   */
  private clientRectsFor(node: any): Array<{ left: number; top: number; width: number; height: number }> {
    this.engine.flushLayout?.();
    const box = node?._primaryBox;
    if (box?.display === 'none') return [];
    if (!box || box.display === 'inline') {
      let ancestor = node;
      const fragments: Array<{ owner: any; fragment: any; ascent: number; descent: number }> = [];
      while (ancestor) {
        const candidate = ancestor._primaryBox;
        if (candidate) {
          const visit = (current: any) => {
            for (const fragment of current.fragments ?? []) {
              if (fragment.element !== node) continue;
              const style = fragment.style;
              const fontStyle = style ? this.engine.layoutEngine.fontStyleOf(style) : null;
              const metrics = fontStyle ? fontMetrics(fontStyle, this.engine.textBackend) : null;
              fragments.push({
                owner: current,
                fragment,
                ascent: metrics?.ascent ?? 0,
                descent: metrics?.descent ?? 0,
              });
            }
            for (const child of current.children ?? []) visit(child);
          };
          visit(candidate);
          if (fragments.length) break;
        }
        ancestor = ancestor.parentElement;
      }
      if (fragments.length) {
        const byLine = new Map<any, Map<number, { left: number; top: number; right: number; bottom: number }>>();
        for (const { owner, fragment, ascent, descent } of fragments) {
          const lineIndex = Number(fragment.lineIndex);
          if (!Number.isSafeInteger(lineIndex) || !owner.lineInfos?.[lineIndex]) continue;
          let lines = byLine.get(owner);
          if (!lines) { lines = new Map(); byLine.set(owner, lines); }
          const current = lines.get(lineIndex);
          const decoration = fragment.inlineDecoration;
          const left = decoration?.x ?? fragment.x;
          const top = decoration?.y ?? fragment.y - ascent;
          const right = left + (decoration?.width ?? fragment.width);
          const bottom = decoration ? decoration.y + decoration.height : fragment.y + descent;
          if (!current) lines.set(lineIndex, { left, top, right, bottom });
          else {
            current.left = Math.min(current.left, left);
            current.top = Math.min(current.top, top);
            current.right = Math.max(current.right, right);
            current.bottom = Math.max(current.bottom, bottom);
          }
        }
        const documentRects: Array<{ left: number; top: number; width: number; height: number }> = [];
        for (const lines of byLine.values()) {
          for (const rect of lines.values()) {
            documentRects.push({
              left: rect.left,
              top: rect.top,
              width: rect.right - rect.left,
              height: rect.bottom - rect.top,
            });
          }
        }
        documentRects.sort((a, b) => a.top - b.top || a.left - b.left);
        if (documentRects.length) return this.toViewportRects(node, this.transformClientRects(node, documentRects));
      }
    }
    if (!box) return [];
    return this.toViewportRects(node, this.transformClientRects(node, [
      { left: box.x, top: box.y, width: box.width, height: box.height },
    ]));
  }

  private toViewportRects(node: any, rects: Array<{ left: number; top: number; width: number; height: number }>): Array<{ left: number; top: number; width: number; height: number }> {
    const rootScroll = this.engine.rootScroll ?? { x: 0, y: 0 };
    const scrollX = this.isViewportFixedSubtree(node) ? 0 : rootScroll.x;
    const scrollY = this.isViewportFixedSubtree(node) ? 0 : rootScroll.y;
    return rects.map(rect => ({ ...rect, left: rect.left - scrollX, top: rect.top - scrollY }));
  }

  private transformClientRects(node: any, rects: Array<{ left: number; top: number; width: number; height: number }>): Array<{ left: number; top: number; width: number; height: number }> {
    const chain: any[] = [];
    let current = node;
    while (current) {
      const box = current._primaryBox;
      if (box) chain.push({ box, isTarget: current === node });
      current = current.parentElement;
    }
    if (!chain.some(item => item.box.transform3D || item.box.transform ||
        (item.box.style?.get('perspective') ?? 'none') !== 'none' || (!item.isTarget && item.box.scroll))) return rects;

    const transformPoint = (startX: number, startY: number) => {
      let point = { x: startX, y: startY, z: 0, w: 1 };
      const apply = (matrix: Matrix4) => {
        const { x, y, z, w } = point;
        point = {
          x: matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12] * w,
          y: matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13] * w,
          z: matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14] * w,
          w: matrix[3] * x + matrix[7] * y + matrix[11] * z + matrix[15] * w,
        };
      };
      for (let index = 0; index < chain.length; index++) {
        const { box, isTarget } = chain[index];
        if (!isTarget && box.scroll) {
          point.x -= box.scroll.x * point.w;
          point.y -= box.scroll.y * point.w;
        }
        if (index > 0) {
          const perspective = this.perspectiveMatrixForBox(box);
          if (perspective) apply(perspective);
          if (!hasPreserved3DContext(box)) point.z = 0;
        }
        const local = (box.transform3D as Matrix4 | null) ?? (box.transform ? [
          box.transform.a, box.transform.b, 0, 0,
          box.transform.c, box.transform.d, 0, 0,
          0, 0, 1, 0,
          box.transform.e, box.transform.f, 0, 1,
        ] as Matrix4 : null);
        if (!local) continue;
        const origin = this.transformOrigin3D(box);
        const around = matrix4Multiply(
          matrix4Translation(box.x + origin.x, box.y + origin.y, origin.z),
          matrix4Multiply(local, matrix4Translation(-box.x - origin.x, -box.y - origin.y, -origin.z)),
        );
        apply(around);
      }
      if (!Number.isFinite(point.x + point.y + point.w) || Math.abs(point.w) < 1e-8) return null;
      return { x: point.x / point.w, y: point.y / point.w };
    };

    return rects.map(rect => {
      const corners = [
        transformPoint(rect.left, rect.top),
        transformPoint(rect.left + rect.width, rect.top),
        transformPoint(rect.left, rect.top + rect.height),
        transformPoint(rect.left + rect.width, rect.top + rect.height),
      ].filter((point): point is { x: number; y: number } => point !== null);
      if (!corners.length) return { left: rect.left, top: rect.top, width: 0, height: 0 };
      const left = Math.min(...corners.map(point => point.x));
      const top = Math.min(...corners.map(point => point.y));
      const right = Math.max(...corners.map(point => point.x));
      const bottom = Math.max(...corners.map(point => point.y));
      return { left, top, width: right - left, height: bottom - top };
    });
  }

  private transformOrigin3D(box: any): { x: number; y: number; z: number } {
    const reference = box.transformReferenceBox?.() ?? { x: 0, y: 0, width: box.width, height: box.height };
    const origin = resolveCssTransformOrigin(box.style?.get('transform-origin') ?? '50% 50%',
      reference.width, reference.height, {
        fontSize: box.style?.fontSizePx ?? 16,
        rootFontSize: box.style?.rootFontSizeRef ?? 16,
        viewportW: box.style?.viewportRef?.width ?? this.engine.viewport?.width ?? 1280,
        viewportH: box.style?.viewportRef?.height ?? this.engine.viewport?.height ?? 800,
        queryContainerW: box.style?.queryContainerSizes?.width,
        queryContainerH: box.style?.queryContainerSizes?.height,
        queryContainerI: box.style?.queryContainerSizes?.inline,
        queryContainerB: box.style?.queryContainerSizes?.block,
        containerW: reference.width, containerH: reference.height,
      }) ?? { x: reference.width / 2, y: reference.height / 2, z: 0 };
    return { x: reference.x + origin.x, y: reference.y + origin.y, z: origin.z };
  }

  private perspectiveMatrixForBox(box: any): Matrix4 | null {
    const raw = box.style?.get('perspective')?.trim();
    if (!raw || raw === 'none') return null;
    const value = parseLengthValue(raw);
    if (!value || value.type === 'percent' || value.type === 'keyword') return null;
    const context = {
      fontSize: box.style?.fontSizePx ?? 16,
      rootFontSize: box.style?.rootFontSizeRef ?? 16,
      viewportW: box.style?.viewportRef?.width ?? this.engine.viewport?.width ?? 1280,
      viewportH: box.style?.viewportRef?.height ?? this.engine.viewport?.height ?? 800,
      queryContainerW: box.style?.queryContainerSizes?.width,
      queryContainerH: box.style?.queryContainerSizes?.height,
      queryContainerI: box.style?.queryContainerSizes?.inline,
      queryContainerB: box.style?.queryContainerSizes?.block,
      containerW: box.width, containerH: box.height,
    };
    const distance = resolveLength(value, context, 'x');
    if (distance === null || distance <= 0) return null;
    const origin = resolveCssPosition(box.style?.get('perspective-origin') ?? '50% 50%', box.width, box.height, context)
      ?? { x: box.width / 2, y: box.height / 2 };
    const projection: Matrix4 = [...IDENTITY4];
    projection[11] = -1 / distance;
    const ox = box.x + origin.x, oy = box.y + origin.y;
    return matrix4Multiply(matrix4Translation(ox, oy, 0),
      matrix4Multiply(projection, matrix4Translation(-ox, -oy, 0)));
  }

  private isViewportFixedSubtree(node: any): boolean {
    let fixed = node;
    while (fixed && fixed !== this.engine.document?.documentElement && fixed !== this.engine.document?.body) {
      if (fixed._primaryBox?.positioned === 'fixed') break;
      fixed = fixed.parentElement;
    }
    if (!fixed || fixed === this.engine.document?.documentElement || fixed === this.engine.document?.body) return false;
    let ancestor = fixed.parentElement;
    while (ancestor) {
      if (establishesFixedContainingBlock(ancestor._primaryBox)) return this.isViewportFixedSubtree(ancestor);
      if (ancestor === this.engine.document?.documentElement || ancestor === this.engine.document?.body) break;
      ancestor = ancestor.parentElement;
    }
    return true;
  }

  private nodeCall(id: unknown, method: unknown, rawArgs: unknown): any {
    const node = this.node(id);
    if (!Array.isArray(rawArgs) || rawArgs.length > 8) throw new Error('Invalid Aurora node method arguments');
    const args = rawArgs.map(value => this.decode(value));
    if (method === 'getElementsByName') {
      if (node.nodeType !== 9) throw new TypeError('getElementsByName requires a document');
      const name = boundedString(args[0], 8192);
      return this.value(this.liveCollectionValue(node, 'getElementsByName', 'HTMLCollection', name));
    }
    if (method === 'getRootNode') {
      let root = node;
      while (root.parentNode) root = root.parentNode;
      return this.value(root);
    }
    if (['setPointerCapture', 'releasePointerCapture', 'hasPointerCapture'].includes(String(method))) {
      if (node.nodeType !== 1) throw new TypeError(`${String(method)} requires an Element`);
      const input = this.engine.input;
      if (!input) throw new Error('Aurora pointer capture is not initialized');
      if (method === 'hasPointerCapture') return input.hasPointerCapture(node, args[0]);
      input[method](node, args[0]);
      return undefined;
    }
    if (method === 'requestSubmit' || method === 'submit') {
      if (node.tagName !== 'form') throw new TypeError(`${String(method)} requires a form element`);
      const input = this.engine.input;
      if (!input) throw new Error('Aurora form submission is not initialized');
      if (method === 'requestSubmit') input.requestSubmit(node, args[0] ?? null);
      else input.submit(node);
      return undefined;
    }
    if (method === 'getContext' && node.tagName === 'canvas') {
      const contextType = boundedString(args[0], 64).toLowerCase();
      return contextType === '2d' ? { __auroraCanvasContext: this.remember(node) } : null;
    }
    if (method === 'getBoundingClientRect' || method === 'getClientRects') {
      this.engine.flushLayout?.();
      const rects = this.clientRectsFor(node);
      if (method === 'getClientRects') return rects.map(rect => this.domRect(rect));
      if (!rects.length) return this.zeroRect();
      const left = Math.min(...rects.map(rect => rect.left));
      const top = Math.min(...rects.map(rect => rect.top));
      const right = Math.max(...rects.map(rect => rect.left + rect.width));
      const bottom = Math.max(...rects.map(rect => rect.top + rect.height));
      return this.domRect({ left, top, width: right - left, height: bottom - top });
    }
    if (method === 'scrollTo' || method === 'scroll' || method === 'scrollBy') {
      const box = node._primaryBox;
      const currentX = Number(box?.scroll?.x ?? node._scrollX ?? 0);
      const currentY = Number(box?.scroll?.y ?? node._scrollY ?? 0);
      const first = args[0];
      const objectArgs = isRecord(first);
      const fallback = method === 'scrollBy' ? 0 : null;
      const x = objectArgs ? Number(first.left ?? fallback ?? currentX) : Number(first ?? fallback ?? currentX);
      const y = objectArgs ? Number(first.top ?? fallback ?? currentY) : Number(args[1] ?? fallback ?? currentY);
      const targetX = method === 'scrollBy' ? currentX + (Number.isFinite(x) ? x : 0) : x;
      const targetY = method === 'scrollBy' ? currentY + (Number.isFinite(y) ? y : 0) : y;
      const behavior = objectArgs && ['auto', 'smooth', 'instant'].includes(String(first.behavior)) ? String(first.behavior) : 'auto';
      if (node === this.engine.document.documentElement || node === this.engine.document.body) this.engine.setRootScroll(targetX, targetY);
      else if (box?.scroll) this.engine.setElementScroll(node, targetX, targetY, { behavior: behavior as any });
      else { node._scrollX = targetX; node._scrollY = targetY; }
      return null;
    }
    if (method === 'scrollIntoView') {
      if (node._primaryBox) {
        const first = args[0];
        const options = isRecord(first) ? first : {};
        const block = typeof first === 'boolean' ? (first ? 'start' : 'end') : String(options.block ?? 'start');
        const inline = String(options.inline ?? 'nearest');
        const behavior = ['auto', 'smooth', 'instant'].includes(String(options.behavior)) ? String(options.behavior) : 'auto';
        this.engine.scrollElementIntoView(node, { block, inline, behavior: behavior as any });
      }
      return null;
    }
    if (method === 'setSelectionRange') {
      const length = String(node.value ?? '').length;
      node._selectionStart = Math.max(0, Math.min(length, Math.trunc(Number(args[0]) || 0)));
      node._selectionEnd = Math.max(node._selectionStart, Math.min(length, Math.trunc(Number(args[1]) || 0)));
      node._caret = node._selectionEnd;
      return null;
    }
    if (method === 'select') {
      node._selectionStart = 0; node._selectionEnd = String(node.value ?? '').length; node._caret = node._selectionEnd;
      return null;
    }
    if (method === 'reportValidity') return typeof node.checkValidity === 'function' ? node.checkValidity() : true;
    if (['show', 'showModal', 'close'].includes(String(method)) && node.tagName === 'dialog') {
      if (method === 'show' && !node.hasAttribute('open')) {
        node.setAttribute('open', '');
        node._state.modal = false;
        this.engine.invalidate('style');
      } else if (method === 'showModal' && !node.hasAttribute('open')) {
        node.setAttribute('open', '');
        node._state.modal = true;
        node._state.modalOrder = this.nextDialogModalOrder++;
        this.engine.invalidate('style');
      } else if (method === 'close' && node.hasAttribute('open')) {
        if (args.length > 0 && args[0] !== undefined) node._state.returnValue = boundedString(args[0], 4096);
        node.removeAttribute('open');
        node._state.modal = false;
        this.engine.invalidate('style');
        dispatchEvent(node, new EngineEvent('close', { bubbles: false, cancelable: false }));
      }
      return null;
    }
    const allowed = new Set(['appendChild', 'insertBefore', 'removeChild', 'replaceChild', 'remove', 'contains', 'hasChildNodes', 'getRootNode', 'isSameNode', 'isEqualNode', 'compareDocumentPosition', 'lookupPrefix', 'lookupNamespaceURI', 'isDefaultNamespace', 'getAttribute', 'setAttribute', 'removeAttribute', 'hasAttribute', 'getAttributeNames', 'querySelector', 'querySelectorAll', 'getElementById', 'createElement', 'createElementNS', 'createTextNode', 'createComment', 'createDocumentFragment', 'getElementsByTagName', 'getElementsByClassName', 'focus', 'blur', 'click', 'matches', 'closest', 'toggleAttribute', 'hasAttributes', 'setAttributeNS', 'getAttributeNS', 'hasAttributeNS', 'removeAttributeNS', 'insertAdjacentHTML', 'insertAdjacentElement', 'normalize', 'cloneNode', 'getBoundingClientRect', 'scrollIntoView', 'setPointerCapture', 'releasePointerCapture', 'hasPointerCapture', 'setSelectionRange', 'select', 'checkValidity', 'reportValidity', 'append', 'prepend', 'before', 'after', 'replaceWith', 'replaceChildren', 'reset', 'appendData', 'deleteData', 'insertData', 'replaceData', 'substringData', 'splitText']);
    if (typeof method !== 'string' || !allowed.has(method) || typeof node[method] !== 'function') {
      const nodeName = String(node.nodeName ?? node.tagName ?? node.nodeType).slice(0, 64);
      throw new Error(`Unsupported Aurora node method: ${String(method).slice(0, 64)} on ${nodeName}`);
    }
    for (const index of [0, 1, 2]) if (typeof args[index] === 'string') args[index] = boundedString(args[index]);
    const result = node[method](...args);
    if (['setAttribute', 'removeAttribute', 'setAttributeNS', 'removeAttributeNS'].includes(String(method)) &&
        (node.tagName === 'style' || node.tagName === 'link')) {
      const nameIndex = method === 'setAttributeNS' || method === 'removeAttributeNS' ? 1 : 0;
      if (String(args[nameIndex] ?? '').toLowerCase() === 'media') {
        const sheet = this.engine.styleSheets.find((candidate: any) => candidate.ownerNode === node);
        if (sheet) this.engine.setStyleSheetMedia(sheet, node.getAttribute('media') ?? '');
      }
    }
    if (node.tagName === 'canvas' && ['setAttribute', 'removeAttribute', 'setAttributeNS', 'removeAttributeNS'].includes(String(method))) {
      const name = String(args[method === 'setAttributeNS' ? 1 : 0] ?? '').toLowerCase();
      if (name === 'width' || name === 'height') {
        if (node._androidCanvasRecorder instanceof CanvasRecorder) {
          node._androidCanvasRecorder.canvas[name] = this.canvasDimension(node, name);
        }
      }
    }
    if (node.tagName === 'img' && ['setAttribute', 'removeAttribute', 'setAttributeNS', 'removeAttributeNS'].includes(String(method))) {
      const name = String(args[method === 'setAttributeNS' || method === 'removeAttributeNS' ? 1 : 0] ?? '').toLowerCase();
      if (name === 'src') this.loadDynamicImage(node, node.getAttribute('src') ?? '');
    }
    if (['getElementsByTagName', 'getElementsByClassName'].includes(String(method))) {
      return this.value(this.liveCollectionValue(node, String(method), 'HTMLCollection', String(args[0] ?? '')));
    }
    const collectionKind = method === 'querySelectorAll' ? 'NodeList'
      : null;
    return this.value(collectionKind && Array.isArray(result)
      ? this.collectionValue(result, collectionKind) : result);
  }

  private zeroRect(): Record<string, number> {
    return { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 };
  }

  private innerText(root: any): string {
    this.engine.flushLayout?.();
    if (!root || root.nodeType === 3) return root?.textContent ?? '';
    let text = '';
    const newline = () => { if (text && !text.endsWith('\n')) text += '\n'; };
    const transform = (value: string, mode: string) => {
      if (mode === 'uppercase') return value.toUpperCase();
      if (mode === 'lowercase') return value.toLowerCase();
      if (mode === 'capitalize') return value.replace(/(^|\s)([\p{L}])/gu, (_match, prefix, letter) => prefix + letter.toUpperCase());
      return value;
    };
    const visit = (node: any, isRoot = false): void => {
      if (node.nodeType === 3) {
        let parent = node.parentNode;
        while (parent && parent.nodeType !== 1) parent = parent.parentNode;
        const style = parent?._computedStyle;
        const whiteSpace = style?.get('white-space') ?? 'normal';
        let value = transform(String(node.data ?? ''), style?.get('text-transform') ?? 'none');
        if (whiteSpace === 'pre' || whiteSpace === 'pre-wrap') value = value.replace(/\r\n?/g, '\n');
        else if (whiteSpace === 'pre-line') value = value.replace(/[\t\r\f ]+/g, ' ').replace(/\r\n?/g, '\n');
        else value = value.replace(/[\t\n\r\f ]+/g, ' ');
        text += value;
        return;
      }
      if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11) return;
      const style = node._computedStyle;
      if (node.nodeType === 1 && (node.hidden || style?.get('display') === 'none' ||
          style?.get('visibility') === 'hidden' || style?.get('visibility') === 'collapse')) return;
      if (node.nodeType === 1 && node.tagName === 'br') { text += '\n'; return; }
      const display = style?.get('display') ?? '';
      const block = ['block', 'flow-root', 'list-item', 'flex', 'grid', 'table', 'table-row', 'table-caption'].includes(display);
      if (!isRoot && block && text) newline();
      for (const child of node.childNodes ?? []) visit(child);
      if (!isRoot && block && text) newline();
    };
    visit(root, true);
    return text.replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n').replace(/\n+$/g, '');
  }

  private loadDynamicImage(node: any, rawUrl: string): void {
    const generation = this.beginDynamicImage(node, rawUrl);
    if (!rawUrl) {
      return;
    }
    let url = '';
    try {
      url = resolveAndroidResourceUrl(boundedString(rawUrl, 8192), this.engine.currentUrl);
      if (/^https?:\/\//i.test(url) && !androidHttpOrigin(url)) {
        throw new TypeError('Android image source is not a valid HTTP URL');
      }
    }
    catch (error) {
      node._androidImageComplete = true;
      node._imageFailed = true;
      dispatchEvent(node, new EngineEvent('error', { bubbles: false, cancelable: false }));
      return;
    }
    Promise.resolve(this.engine.resources.loadImage(url)).then((image: any) => {
      this.completeDynamicImage(node, generation, image ?? null);
    }).catch(() => {
      this.completeDynamicImage(node, generation, null);
    });
  }

  private beginDynamicImage(node: any, rawUrl: string): number {
    const generation = (this.imageLoadGenerations.get(node) ?? 0) + 1;
    this.imageLoadGenerations.set(node, generation);
    node._androidImageComplete = !rawUrl;
    node._loadedImage = null;
    node._imageFailed = false;
    node.naturalWidth = 0;
    node.naturalHeight = 0;
    this.engine.invalidate('layout');
    return generation;
  }

  private completeDynamicImage(node: any, generation: number, image: any | null): void {
    if (this.disposed || this.imageLoadGenerations.get(node) !== generation) return;
    node._androidImageComplete = true;
    node._loadedImage = image;
    node._imageFailed = !image;
    node.naturalWidth = Number(image?.naturalWidth ?? 0);
    node.naturalHeight = Number(image?.naturalHeight ?? 0);
    this.engine.invalidate('layout');
    dispatchEvent(node, new EngineEvent(image ? 'load' : 'error', { bubbles: false, cancelable: false }));
  }

  private imageBlobBegin(request: Record<string, any>): number {
    const node = this.node(request.nodeId);
    const url = boundedString(request.url, 8192);
    if (node.tagName !== 'img' || !url.startsWith(`blob:${this.origin}/`)) {
      throw new TypeError('Android Blob image source is invalid or cross-origin');
    }
    node.setAttribute('src', url);
    return this.beginDynamicImage(node, url);
  }

  private imageBlobFinish(request: Record<string, any>): boolean {
    const node = this.node(request.nodeId);
    const url = boundedString(request.url, 8192);
    const generation = Number(request.generation);
    if (node.tagName !== 'img' || !Number.isSafeInteger(generation) || generation <= 0 ||
        this.imageLoadGenerations.get(node) !== generation || node.getAttribute('src') !== url) return false;
    let image: any = null;
    if (request.imageId !== null) {
      const id = request.imageId;
      const width = request.width, height = request.height;
      if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id) || !Number.isSafeInteger(width) || width < 1 ||
          !Number.isSafeInteger(height) || height < 1 || width * height > 1_250_000) {
        throw new TypeError('Android Blob image decoder returned an invalid image descriptor');
      }
      image = { src: url, __auroraAndroidImageId: id, naturalWidth: width, naturalHeight: height, width, height };
    }
    if (image) this.cacheBlobImageResource(url, image, false);
    this.completeDynamicImage(node, generation, image);
    return true;
  }

  private imageBlobCache(request: Record<string, any>): boolean {
    const url = boundedString(request.url, 8192);
    if (!url.startsWith(`blob:${this.origin}/`)) throw new TypeError('Android Blob image resource is invalid or cross-origin');
    const id = request.imageId, width = request.width, height = request.height;
    if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id) || !Number.isSafeInteger(width) || width < 1 ||
        !Number.isSafeInteger(height) || height < 1 || width * height > 1_250_000) {
      throw new TypeError('Android Blob image decoder returned an invalid image descriptor');
    }
    const image = { src: url, __auroraAndroidImageId: id, naturalWidth: width, naturalHeight: height, width, height };
    return this.cacheBlobImageResource(url, image, true);
  }

  private cacheBlobImageResource(url: string, image: any, notify: boolean): boolean {
    const resources = this.engine.resources as any;
    if (!(resources?.imageCache instanceof Map)) return false;
    const existing = resources.imageCache.get(url);
    if (existing?.__auroraAndroidImageId === image.__auroraAndroidImageId) return true;
    resources.pendingImages?.delete(url);
    resources.imageCache.set(url, image);
    if (notify) {
      try { resources.onImageSettled?.(); } catch { /* Resource load notifications are best effort. */ }
      this.engine.invalidate('layout');
    }
    return true;
  }

  private ensureCanvasRecorder(node: any): CanvasRecorder {
    if (node.tagName !== 'canvas') throw new Error('Canvas context requires an HTML canvas element');
    if (node._androidCanvasRecorder instanceof CanvasRecorder) return node._androidCanvasRecorder;
    if (this.pageCanvases.size >= MAX_PAGE_CANVASES) throw new Error(`Android pages are limited to ${MAX_PAGE_CANVASES} canvas contexts`);
    const recorder = new CanvasRecorder(this.canvasDimension(node, 'width'), this.canvasDimension(node, 'height'), this.nativePixelReadback);
    recorder.onChange = () => this.engine.invalidate('paint');
    node._androidCanvasRecorder = recorder;
    this.pageCanvases.add(recorder);
    return recorder;
  }

  private canvasDimension(node: any, name: 'width' | 'height'): number {
    if (node._androidCanvasRecorder instanceof CanvasRecorder) return Number(node._androidCanvasRecorder.canvas[name]);
    const fallback = name === 'width' ? 300 : 150;
    const raw = node.getAttribute(name);
    const parsed = raw === null ? fallback : Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? Math.min(16_384, parsed) : fallback;
  }

  private canvasContextFor(id: unknown): any {
    const node = this.node(id);
    if (node.tagName !== 'canvas') throw new Error('Canvas context requires an HTML canvas element');
    return this.ensureCanvasRecorder(node).context;
  }

  private canvasRelease(rawId: unknown): boolean {
    const id = Number(rawId);
    if (!Number.isSafeInteger(id)) throw new Error('Invalid Android Canvas release reference');
    const node = this.node(id);
    if (node.tagName !== 'canvas') throw new TypeError('Android Canvas release requires a canvas');
    const recorder = node._androidCanvasRecorder;
    if (recorder instanceof CanvasRecorder) {
      recorder.onChange = null;
      node._androidCanvasRecorder = null;
      this.pageCanvases.delete(recorder);
    }
    this.nodeById.delete(id);
    return true;
  }

  private canvasGet(id: unknown, key: unknown): any {
    const allowed = new Set(['fillStyle', 'strokeStyle', 'font', 'textAlign', 'textBaseline', 'letterSpacing', 'fontStretch', 'lineWidth', 'lineCap', 'lineJoin', 'miterLimit', 'lineDashOffset', 'globalAlpha', 'globalCompositeOperation', 'imageSmoothingEnabled', 'imageSmoothingQuality', 'filter', 'shadowBlur', 'shadowColor', 'shadowOffsetX', 'shadowOffsetY']);
    if (typeof key !== 'string' || !allowed.has(key)) throw new Error('Unsupported Android Canvas property');
    return this.value(this.canvasContextFor(id)[key]);
  }

  private canvasSet(id: unknown, key: unknown, rawValue: unknown): boolean {
    const allowed = new Set(['fillStyle', 'strokeStyle', 'font', 'textAlign', 'textBaseline', 'letterSpacing', 'fontStretch', 'lineWidth', 'lineCap', 'lineJoin', 'miterLimit', 'lineDashOffset', 'globalAlpha', 'globalCompositeOperation', 'imageSmoothingEnabled', 'imageSmoothingQuality', 'filter', 'shadowBlur', 'shadowColor', 'shadowOffsetX', 'shadowOffsetY']);
    if (typeof key !== 'string' || !allowed.has(key)) throw new Error('Unsupported Android Canvas property write');
    const value = this.decode(rawValue);
    if (typeof value === 'string' && value.length > 2048) throw new Error('Canvas property value exceeds the Android limit');
    this.canvasContextFor(id)[key] = value;
    return true;
  }

  private canvasPixelBegin(request: Record<string, any>): number {
    const contextId = Number(request.id);
    const width = Number(request.width), height = Number(request.height), dataLength = Number(request.dataLength);
    const args = request.args;
    if (!Number.isSafeInteger(contextId) || !Number.isInteger(width) || !Number.isInteger(height)
        || width <= 0 || height <= 0 || width > 4096 || height > 4096
        || width * height * 4 > MAX_CANVAS_PIXEL_BYTES || !Array.isArray(args)
        || (args.length !== 2 && args.length !== 6)
        || !args.every((value: unknown) => typeof value === 'number' && Number.isFinite(value))) {
      throw new Error('Canvas pixel transfer dimensions or coordinates are invalid');
    }
    const expectedLength = Math.ceil(width * height * 4 / 3) * 4;
    if (dataLength !== expectedLength || dataLength > Math.ceil(MAX_CANVAS_PIXEL_BYTES / 3) * 4
        || this.canvasPixelTransfers.size >= 2) {
      throw new Error('Canvas pixel transfer exceeds the Android buffer limit');
    }
    this.canvasContextFor(contextId);
    const transferId = this.nextCanvasPixelTransferId++;
    this.canvasPixelTransfers.set(transferId, {
      contextId, width, height, expectedLength, args: args as number[], encoded: '',
    });
    return transferId;
  }

  private canvasPixelChunk(request: Record<string, any>): boolean {
    const transfer = this.canvasPixelTransfers.get(Number(request.transferId));
    const offset = Number(request.offset);
    const chunk = typeof request.chunk === 'string' ? request.chunk : '';
    if (!transfer || !Number.isSafeInteger(offset) || offset !== transfer.encoded.length
        || chunk.length === 0 || chunk.length > MAX_FETCH_REQUEST_CHUNK_CHARS
        || transfer.encoded.length + chunk.length > transfer.expectedLength
        || !/^[A-Za-z0-9+/]*={0,2}$/.test(chunk)
        || (chunk.includes('=') && transfer.encoded.length + chunk.length !== transfer.expectedLength)) {
      throw new Error('Canvas pixel transfer chunk is invalid or out of order');
    }
    transfer.encoded += chunk;
    return true;
  }

  private canvasPixelCommit(rawId: unknown): boolean {
    const id = Number(rawId);
    const transfer = this.canvasPixelTransfers.get(id);
    if (!transfer || transfer.encoded.length !== transfer.expectedLength) {
      throw new Error('Canvas pixel transfer is incomplete');
    }
    this.canvasPixelTransfers.delete(id);
    const imageData = {
      width: transfer.width,
      height: transfer.height,
      __pixelBase64: transfer.encoded,
    };
    this.canvasContextFor(transfer.contextId).putImageData(imageData, ...transfer.args);
    return true;
  }

  private canvasCall(id: unknown, method: unknown, rawArgs: unknown): any {
    const allowed = new Set(['save', 'restore', 'reset', 'getContextAttributes', 'beginPath', 'closePath', 'moveTo', 'lineTo', 'rect', 'roundRect', 'arc', 'ellipse', 'arcTo', 'quadraticCurveTo', 'bezierCurveTo', 'clip', 'fill', 'stroke', 'isPointInPath', 'isPointInStroke', 'fillRect', 'clearRect', 'strokeRect', 'fillText', 'strokeText', 'translate', 'scale', 'rotate', 'transform', 'setTransform', 'resetTransform', 'getTransform', 'setLineDash', 'getLineDash', 'createLinearGradient', 'createRadialGradient', 'createConicGradient', 'createPattern', 'drawImage', 'getImageData', 'putImageData', 'measureText', 'getImageSmoothingQuality']);
    if (typeof method !== 'string' || !allowed.has(method) || !Array.isArray(rawArgs) || rawArgs.length > 9) throw new Error('Unsupported Android Canvas method');
    const args = rawArgs.map((value: unknown) => this.decode(value));
    if ((method === 'drawImage' || method === 'createPattern') && isDomNode(args[0])) {
      const source = args[0];
      args[0] = source.tagName === 'canvas'
        ? this.ensureCanvasRecorder(source).canvas
        : source._loadedImage ?? source;
    }
    if (method === 'measureText') return this.measureCanvasText(this.canvasContextFor(id), args[0]);
    const result = this.canvasContextFor(id)[method](...args);
    if (method === 'getImageData') return {
      __auroraImageData: true, width: result.width, height: result.height,
      dataBase64: encodeCanvasPixelBytes(result.data),
    };
    return this.value(result);
  }

  private measureCanvasText(context: any, rawText: unknown): Record<string, number> {
    const text = boundedString(String(rawText ?? ''), 4096);
    const font = String(context.font ?? '10px sans-serif');
    const match = /(?:^|\s)(\d+(?:\.\d+)?)(px|pt|pc|in|cm|mm|q|em|rem|%)\s*(?:\/\s*[^\s]+\s*)?(.+)$/i.exec(font.trim());
    const sizeValue = match ? Number(match[1]) : 10;
    const unitScale: Record<string, number> = { px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6, em: 16, rem: 16, '%': 0.16 };
    const size = Math.max(1, Math.min(512, sizeValue * unitScale[(match?.[2] ?? 'px').toLowerCase()]));
    const family = (match?.[3] ?? font).trim().replace(/^['"]|['"]$/g, '') || 'sans-serif';
    const prefix = match ? font.slice(0, match.index! + match[0].length - match[3].length).trim() : '';
    const weightToken = prefix.match(/(?:^|\s)([1-9]00|bold|bolder|lighter)(?:\s|$)/i)?.[1] ?? '400';
    const weight = /^\d+$/.test(weightToken) ? Number(weightToken) : /bold/i.test(weightToken) ? 700 : 400;
    const spacing = Number.parseFloat(String(context.letterSpacing ?? '0'));
    const style = {
      family, size, weight,
      style: /(?:^|\s)(italic|oblique)(?:\s|$)/i.exec(prefix)?.[1]?.toLowerCase() ?? 'normal',
      fontStretch: String(context.fontStretch ?? 'normal'),
      letterSpacing: Number.isFinite(spacing) ? spacing : 0,
    };
    const width = this.engine.textBackend.measureText(text, style);
    const metrics = this.engine.textBackend.fontMetrics(style);
    const hasInk = /[^\s]/u.test(text);
    const ascent = hasInk ? metrics.ascent : 0;
    const descent = hasInk ? metrics.descent : 0;
    return {
      width,
      actualBoundingBoxLeft: 0,
      actualBoundingBoxRight: hasInk ? width : 0,
      actualBoundingBoxAscent: ascent,
      actualBoundingBoxDescent: descent,
      fontBoundingBoxAscent: metrics.ascent,
      fontBoundingBoxDescent: metrics.descent,
      emHeightAscent: metrics.ascent,
      emHeightDescent: metrics.descent,
      hangingBaseline: metrics.ascent * 0.8,
      alphabeticBaseline: 0,
      ideographicBaseline: metrics.descent,
    };
  }

  private canvasPathCreate(request: Record<string, any>): number {
    if (this.canvasPaths.size >= MAX_PAGE_PATH2D_OBJECTS) {
      throw new Error(`Android page Path2D limit reached (${MAX_PAGE_PATH2D_OBJECTS})`);
    }
    let path: CanvasPath2D;
    if (request.sourceId !== null && request.sourceId !== undefined) {
      const sourceId = Number(request.sourceId);
      const source = this.canvasPaths.get(sourceId);
      if (!Number.isSafeInteger(sourceId) || !source) throw new Error('Unknown Android Canvas Path2D source');
      path = new CanvasPath2D(source);
    } else if (request.data !== null && request.data !== undefined) {
      if (typeof request.data !== 'string') throw new TypeError('Path2D data must be a string');
      const data = boundedString(request.data, MAX_DOM_STRING_CHARS);
      path = new CanvasPath2D(data, (context, source) => traceSvgPathData(context, source));
    } else {
      path = new CanvasPath2D();
    }
    if (this.totalCanvasPathSegments() + path.segmentCount > MAX_PAGE_PATH2D_SEGMENTS) {
      throw new Error(`Android page Path2D segment limit reached (${MAX_PAGE_PATH2D_SEGMENTS})`);
    }
    const id = this.nextCanvasPathId++;
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Android Canvas Path2D identifiers are exhausted');
    this.canvasPaths.set(id, path);
    return id;
  }

  private canvasPathCall(request: Record<string, any>): boolean {
    const id = Number(request.id);
    const path = this.canvasPaths.get(id);
    const method = request.method;
    const allowed = new Set(['addPath', 'closePath', 'moveTo', 'lineTo', 'rect', 'roundRect', 'arc',
      'ellipse', 'arcTo', 'quadraticCurveTo', 'bezierCurveTo']);
    if (!Number.isSafeInteger(id) || !path || typeof method !== 'string' || !allowed.has(method) ||
        !Array.isArray(request.args) || request.args.length > 8) {
      throw new Error('Unsupported Android Path2D operation');
    }
    const args = request.args.map((value: unknown) => this.decode(value));
    const previous = path.getSegments();
    try {
      (path as any)[method](...args);
      if (this.totalCanvasPathSegments() > MAX_PAGE_PATH2D_SEGMENTS) {
        throw new Error(`Android page Path2D segment limit reached (${MAX_PAGE_PATH2D_SEGMENTS})`);
      }
    } catch (error) {
      this.canvasPaths.set(id, CanvasPath2D.fromSegments(previous));
      throw error;
    }
    return true;
  }

  private totalCanvasPathSegments(): number {
    let total = 0;
    for (const path of this.canvasPaths.values()) total += path.segmentCount;
    return total;
  }

  private canvasGradientStop(request: Record<string, any>): boolean {
    const gradient = this.canvasGradients.get(Number(request.id));
    if (!gradient || typeof gradient.addColorStop !== 'function') throw new Error('Unknown Android Canvas gradient');
    const offset = Number(request.offset);
    if (!Number.isFinite(offset) || typeof request.color !== 'string' || request.color.length > 2048) throw new Error('Invalid Android Canvas gradient stop');
    gradient.addColorStop(offset, request.color);
    return true;
  }

  private canvasPatternTransform(request: Record<string, any>): boolean {
    const pattern = this.canvasPatterns.get(Number(request.id));
    if (!pattern || typeof pattern.setTransform !== 'function') throw new Error('Unknown Android Canvas pattern');
    const transform = this.decode(request.transform);
    if (!isRecord(transform)) throw new Error('Invalid Android Canvas pattern transform');
    pattern.setTransform(transform);
    return true;
  }

  private selectionTextOffset(request: Record<string, any>): number {
    const target = this.decode(request.target);
    const offset = Number(request.offset);
    if (!isDomNode(target) || !Number.isFinite(offset)) throw new Error('Invalid Android selection text offset');
    return this.engine.documentTextOffset(target, Math.trunc(offset));
  }

  private selectionPaintRange(request: Record<string, any>): boolean {
    const textLength = String(this.engine.document?.textContent ?? '').length;
    const validOffset = (value: unknown) => value == null ? null : Math.max(0, Math.min(textLength, Math.trunc(Number(value) || 0)));
    const start = validOffset(request.start);
    const end = validOffset(request.end);
    this.engine.setSelectionPaintRange(start, end);
    return true;
  }

  private parseMatrix(input: unknown): number[] | null {
    const source = boundedString(input, 2048);
    return parseTransformMatrix4(source);
  }

  private cssSupports(rawArgs: unknown): boolean {
    if (!Array.isArray(rawArgs) || rawArgs.length < 1 || rawArgs.length > 2) return false;
    const args = rawArgs.map(value => boundedString(value, 8192));
    return args.length === 1 ? supportsCondition(args[0]) : supportsDeclaration(args[0], args[1]);
  }

  private cssRegisterProperty(rawOptions: unknown): boolean {
    const options = this.decode(rawOptions);
    if (!isRecord(options)) throw new TypeError('CSS.registerProperty requires an options object');
    const name = boundedString(options.name, 256);
    const syntax = boundedString(options.syntax, 256).trim();
    if (!/^--[-\w]+$/.test(name)) throw new SyntaxError('Invalid custom property name');
    if (!isSupportedPropertySyntax(syntax)) throw new SyntaxError('Unsupported custom property syntax');
    if (typeof options.inherits !== 'boolean') throw new TypeError('CSS.registerProperty requires an inherits boolean');
    const initialValue = options.initialValue == null ? null : boundedString(options.initialValue, 2048);
    if (initialValue === null && syntax !== '*') throw new SyntaxError('An initialValue is required for this syntax');
    if (initialValue !== null && (/^(inherit|initial|unset|revert|revert-layer)$/i.test(initialValue.trim()) ||
        !propertySyntaxMatches(syntax, initialValue) || syntax !== '*' && !isComputationallyIndependentInitialValue(initialValue))) {
      throw new SyntaxError('Invalid or dependent custom property initialValue');
    }
    if (!this.engine.registerCustomProperty({ type: 'property', name, syntax, inherits: options.inherits, initialValue, media: null })) {
      throw new Error(`The property ${name} is already registered`);
    }
    return true;
  }

  private windowGet(key: unknown): number {
    const allowed = new Set(['innerWidth', 'innerHeight', 'outerWidth', 'outerHeight', 'scrollX', 'scrollY', 'pageXOffset', 'pageYOffset', 'devicePixelRatio']);
    if (typeof key !== 'string' || !allowed.has(key)) throw new Error('Unsupported Android window property');
    if (key === 'innerWidth' || key === 'outerWidth') return this.engine.viewport.width;
    if (key === 'innerHeight' || key === 'outerHeight') return this.engine.viewport.height;
    if (key === 'devicePixelRatio') return this.engine.dpr ?? 1;
    return key === 'scrollX' || key === 'pageXOffset' ? this.engine.rootScroll.x : this.engine.rootScroll.y;
  }

  private windowScroll(request: Record<string, any>): boolean {
    const current = this.engine.rootScroll;
    let left = Number(request.left), top = Number(request.top);
    if (!Number.isFinite(left)) left = current.x;
    if (!Number.isFinite(top)) top = current.y;
    if (request.relative) { left += current.x; top += current.y; }
    const behavior = ['auto', 'smooth', 'instant'].includes(request.behavior) ? request.behavior : 'auto';
    this.engine.setRootScroll(left, top, { behavior });
    return true;
  }

  private pageDialog(kind: 'alert' | 'confirm' | 'prompt', rawValue: unknown): boolean {
    const value = boundedString(rawValue, 4096);
    if (kind !== 'prompt') this.consoleSink('log', [`[${kind}]`, value]);
    return true;
  }

  private styleGet(id: unknown, key: unknown): any {
    const node = this.node(id);
    if (!node.style || (key !== 'length' && key !== 'cssText')) throw new Error('Unsupported Aurora style property');
    return this.value(node.style[key]);
  }

  private styleSet(id: unknown, key: unknown, rawValue: unknown): boolean {
    const node = this.node(id);
    if (!node.style || key !== 'cssText') throw new Error('Unsupported Aurora style property write');
    node.style.cssText = boundedString(this.decode(rawValue));
    return true;
  }

  private styleCall(id: unknown, method: unknown, rawArgs: unknown): any {
    const node = this.node(id);
    if (!node.style || !Array.isArray(rawArgs) || rawArgs.length > 3) throw new Error('Invalid Aurora style call');
    const allowed = new Set(['setProperty', 'getPropertyValue', 'getPropertyPriority', 'removeProperty', 'item']);
    if (typeof method !== 'string' || !allowed.has(method)) throw new Error('Unsupported Aurora style method');
    const args = rawArgs.map((value: any) => typeof value === 'string' ? boundedString(value, 8192) : value);
    return this.value(node.style[method](...args));
  }

  private classListGet(id: unknown, key: unknown): any {
    const node = this.node(id);
    if (!node.classList || !['length', 'value'].includes(String(key))) throw new Error('Unsupported Aurora classList property');
    return dispatchDomTokenList(node, { kind: 'get', key: String(key) as 'length' | 'value' });
  }

  private classListSet(id: unknown, rawValue: unknown): boolean {
    const node = this.node(id);
    if (!node.classList) throw new Error('Unsupported Aurora classList write');
    return dispatchDomTokenList(node, { kind: 'set', key: 'value', value: boundedString(rawValue, 8192) }) as boolean;
  }

  private classListCall(id: unknown, method: unknown, rawArgs: unknown): any {
    const node = this.node(id);
    if (!node.classList || !Array.isArray(rawArgs) || rawArgs.length > 32) throw new Error('Invalid Aurora classList call');
    if (!['add', 'remove', 'contains', 'toggle', 'item', 'replace'].includes(String(method))) throw new Error('Unsupported Aurora classList method');
    const args = rawArgs.map(value => this.decode(value));
    return this.value(dispatchDomTokenList(node, { kind: 'call', method: String(method) as any, args }));
  }

  private addGuestListener(request: Record<string, any>): boolean {
    const id = Number(request.listenerId);
    const type = boundedString(request.type, 128);
    if (!Number.isSafeInteger(id) || id <= 0 || this.eventListeners.has(id) || this.windowListeners.has(id) || this.mediaListenerToQuery.has(id)) throw new Error('Invalid guest event listener identifier');
    const listener: EventListener = { id, type, callback: id, capture: !!request.capture, once: !!request.once };
    const handler = (event: EngineEvent) => this.deliverEvent(id, event, listener, request.target === 'window');
    if (request.target === 'window') this.windowListeners.set(id, { listener, handler });
    else if (request.target === 'node') {
      const target = request.id === 0 ? this.engine.document : this.node(request.id);
      target.addEventListener(type, handler, { capture: listener.capture, once: false });
      this.eventListeners.set(id, { target, listener, handler });
    } else throw new Error('Invalid guest event target');
    return true;
  }

  private removeGuestListener(id: number): boolean {
    const record = this.eventListeners.get(id);
    if (record) {
      record.target.removeEventListener(record.listener.type, record.handler, record.listener.capture);
      this.eventListeners.delete(id);
      return true;
    }
    if (this.windowListeners.delete(id)) return true;
    const queryId = this.mediaListenerToQuery.get(id);
    if (queryId === undefined) return false;
    this.mediaQueries.get(queryId)?.listeners.delete(id);
    this.mediaListenerToQuery.delete(id);
    return true;
  }

  private deliverEvent(listenerId: number, event: EngineEvent, _listener: EventListener, isWindow = false): void {
    const eventId = this.nextEventId++;
    this.eventsById.set(eventId, event);
    const payload = {
      listenerId,
      eventId,
      event: serializableEvent(event, node => this.remember(node)),
    };
    this.evaluateGuest('globalThis.__auroraDeliverListener(' + JSON.stringify(payload) + ')', '<aurora-event>', eventId);
  }

  private mediaQuery(id: unknown): { query: string; matches: boolean; listeners: Set<number> } {
    const record = this.mediaQueries.get(Number(id));
    if (!record) throw new Error('Unknown media query list');
    return record;
  }

  private createMediaQuery(rawQuery: unknown): number {
    if (this.mediaQueries.size >= 128) throw new Error('Android media query list limit reached');
    const query = boundedString(rawQuery, 2048);
    const id = this.nextMediaId++;
    this.mediaQueries.set(id, { query, matches: this.engine.evaluateMediaQuery(query), listeners: new Set() });
    return id;
  }

  private addMediaListener(rawId: unknown, rawListenerId: unknown): boolean {
    const record = this.mediaQuery(rawId);
    const listenerId = Number(rawListenerId);
    if (!Number.isSafeInteger(listenerId) || listenerId <= 0 || this.eventListeners.has(listenerId) || this.windowListeners.has(listenerId) || this.mediaListenerToQuery.has(listenerId)) {
      throw new Error('Invalid media query listener identifier');
    }
    if (record.listeners.size >= 256) throw new Error('Android media query listener limit reached');
    record.listeners.add(listenerId);
    this.mediaListenerToQuery.set(listenerId, Number(rawId));
    return true;
  }

  private deliverMediaChange(queryId: number, listenerId: number, query: string, matches: boolean): void {
    const eventId = this.nextEventId++;
    const event = new EngineEvent('change', { bubbles: false, cancelable: false });
    Object.assign(event, { media: query, matches });
    this.eventsById.set(eventId, event);
    const payload = {
      listenerId,
      eventId,
      event: {
        ...serializableEvent(event, node => this.remember(node)),
        __auroraMediaQuery: true,
        target: { __auroraMedia: queryId },
        currentTarget: { __auroraMedia: queryId },
      },
    };
    this.evaluateGuest('globalThis.__auroraDeliverListener(' + JSON.stringify(payload) + ')', '<MediaQueryList>', eventId);
  }

  private eventControl(request: Record<string, any>): boolean {
    const event = this.eventsById.get(Number(request.eventId));
    if (!event) throw new Error('Guest event is no longer active');
    switch (request.action) {
      case 'preventDefault': event.preventDefault(); return true;
      case 'stopPropagation': event.stopPropagation(); return true;
      case 'stopImmediatePropagation': event.stopImmediatePropagation(); return true;
      default: throw new Error('Unsupported guest event action');
    }
  }

  private dispatchSyntheticEvent(request: Record<string, any>): boolean {
    const windowTarget = request.target === 'window';
    const target = windowTarget ? null : this.node(request.id);
    if (typeof request.type !== 'string' || !/^[a-z][a-z0-9:_-]{0,63}$/i.test(request.type)) throw new Error('Invalid guest event type');
    const event = new EngineEvent(request.type, {
      bubbles: !!request.bubbles, cancelable: !!request.cancelable, composed: !!request.composed, detail: request.detail,
      clientX: request.clientX, clientY: request.clientY, pageX: request.pageX, pageY: request.pageY,
      screenX: request.screenX, screenY: request.screenY, button: request.button, buttons: request.buttons,
      altKey: request.altKey, ctrlKey: request.ctrlKey, shiftKey: request.shiftKey, metaKey: request.metaKey,
      key: request.key, code: request.code, location: request.location, repeat: request.repeat,
      keyCode: request.keyCode, which: request.which, pointerId: request.pointerId,
      pointerType: request.pointerType, isPrimary: request.isPrimary,
      deltaX: request.deltaX, deltaY: request.deltaY, deltaZ: request.deltaZ, deltaMode: request.deltaMode,
      data: request.data, inputType: request.inputType, isComposing: request.isComposing,
      relatedTarget: request.relatedTarget && Number.isSafeInteger(request.relatedTarget.__auroraNode)
        ? this.node(request.relatedTarget.__auroraNode)
        : null,
    });
    Object.assign(event, {
      composed: !!request.composed,
      screenX: Number(request.screenX) || 0, screenY: Number(request.screenY) || 0,
      movementX: Number(request.movementX) || 0, movementY: Number(request.movementY) || 0,
      location: Number(request.location) || 0, keyCode: Number(request.keyCode) || 0,
      which: Number(request.which) || Number(request.keyCode) || 0,
      pointerId: Number(request.pointerId) || 0, pointerType: typeof request.pointerType === 'string' ? request.pointerType : '',
      isPrimary: !!request.isPrimary, deltaZ: Number(request.deltaZ) || 0,
      isComposing: !!request.isComposing,
    });
    event.defaultPrevented = !!request.defaultPrevented;
    if (!windowTarget) return dispatchEvent(target, event);
    for (const record of [...this.windowListeners.values()]) {
      if (record.listener.type === request.type) record.handler(event);
    }
    return !event.defaultPrevented;
  }

  private scheduleTimer(rawDelay: unknown, repeat: boolean): number {
    if (this.guestTimers.size >= 256) throw new Error('Android guest timer queue is full');
    const delay = Math.max(repeat ? 4 : 1, Math.min(86_400_000, Number(rawDelay) || 0));
    let id = 0;
    const schedulerId = repeat
      ? this.scheduler.setInterval(() => this.deliverTimer(id, 0, false), delay)
      : this.scheduler.setTimeout(() => { this.deliverTimer(id, 0, false); this.guestTimers.delete(id); }, delay);
    id = Number(schedulerId);
    this.guestTimers.set(id, { kind: 'timer', schedulerId: id });
    return id;
  }

  private scheduleFrame(): number {
    if (this.guestTimers.size >= 128) throw new Error('Android guest frame queue is full');
    let id = 0;
    const schedulerId = this.scheduler.requestFrame(timestamp => {
      this.deliverTimer(id, timestamp, true);
      this.guestTimers.delete(id);
    });
    id = Number(schedulerId);
    this.guestTimers.set(id, { kind: 'frame', schedulerId: id });
    return id;
  }

  private clearTimer(rawId: unknown, kind: 'timer' | 'frame'): boolean {
    const id = Number(rawId);
    const timer = this.guestTimers.get(id);
    if (!timer || timer.kind !== kind) return false;
    if (kind === 'frame') this.scheduler.cancelFrame(timer.schedulerId);
    else { this.scheduler.clearTimeout(timer.schedulerId); this.scheduler.clearInterval(timer.schedulerId); }
    this.guestTimers.delete(id);
    return true;
  }

  private deliverTimer(id: number, timestamp: number, frame: boolean): void {
    this.evaluateGuest('globalThis.__auroraDeliverTimer(' + id + ',' + Number(timestamp || 0) + ',' + (frame ? 'true' : 'false') + ')', frame ? '<requestAnimationFrame>' : '<timer>');
  }

  private locationGet(key: unknown): string {
    const allowed = new Set(['href', 'origin', 'protocol', 'host', 'hostname', 'port', 'pathname', 'search', 'hash']);
    if (typeof key !== 'string' || !allowed.has(key)) throw new Error('Unsupported location property');
    const parts = this.urlParts(this.engine.currentUrl || 'about:blank');
    return key === 'href' ? parts.href : parts[key];
  }

  private locationSet(key: unknown, rawValue: unknown): boolean {
    if (key === 'href') return this.navigate(rawValue);
    const parts = this.urlParts(this.engine.currentUrl);
    const value = boundedString(rawValue, 8192);
    let target: string;
    switch (key) {
      case 'hash': target = parts.href.split('#')[0] + (value && value !== '#' ? (value.startsWith('#') ? value : '#' + value) : ''); break;
      case 'search': target = parts.href.split('#')[0].split('?')[0] + (value && value !== '?' ? (value.startsWith('?') ? value : '?' + value) : '') + parts.hash; break;
      case 'pathname': target = parts.origin + (value.startsWith('/') ? value : '/' + value) + parts.search + parts.hash; break;
      case 'host': target = parts.protocol + '//' + value + parts.pathname + parts.search + parts.hash; break;
      case 'hostname': target = parts.protocol + '//' + value + (parts.port ? ':' + parts.port : '') + parts.pathname + parts.search + parts.hash; break;
      case 'port': target = parts.protocol + '//' + parts.hostname + (value ? ':' + value : '') + parts.pathname + parts.search + parts.hash; break;
      case 'protocol': target = value.replace(/:?$/, ':') + parts.href.slice(parts.protocol.length); break;
      default: throw new Error('Unsupported location property write');
    }
    return this.navigate(target);
  }

  private parseUrl(rawInput: unknown, rawBase: unknown): Record<string, string> {
    const input = boundedString(rawInput, 8192);
    const base = boundedString(rawBase || this.engine.currentUrl || 'https://aurora.invalid/', 8192);
    const resolved = resolveAndroidResourceUrl(input, base);
    if (!/^[a-z][a-z0-9+.-]*:/i.test(resolved)) throw new Error('Invalid URL');
    return this.urlParts(resolved);
  }

  private formEntries(id: unknown, rawSubmitter?: unknown): Array<[string, string]> {
    const form = this.node(id);
    if (form.tagName !== 'form') throw new TypeError('FormData constructor requires a form element');
    const submitter = rawSubmitter == null ? null : this.decode(rawSubmitter);
    if (submitter) {
      const tag = String(submitter.tagName ?? '').toLowerCase();
      const type = String(submitter.getAttribute?.('type') ?? (tag === 'button' ? 'submit' : 'text')).toLowerCase();
      const owner = submitter.form;
      if (!((tag === 'button' && type === 'submit') || (tag === 'input' && (type === 'submit' || type === 'image')))
          || owner !== form) {
        throw new TypeError('FormData submitter must be a submit button owned by the form');
      }
    }
    const pairs: Array<[string, string]> = [];
    const controls = [...new Set([
      ...this.engine.document.querySelectorAll('input,select,textarea,button'),
      ...form.querySelectorAll('input,select,textarea,button'),
    ])].filter((control: any) => control.form === form);
    if (controls.length > MAX_QUERY_RESULTS) throw new RangeError('Android FormData control limit reached');
    const append = (name: string, value: unknown) => {
      if (pairs.length >= 1024) throw new RangeError('Android FormData is limited to 1,024 entries');
      pairs.push([boundedString(name, 8192), boundedString(value, MAX_DOM_STRING_CHARS)]);
    };
    const disabledByFieldset = (control: any) => {
      let ancestor = control.parentElement;
      while (ancestor) {
        if (ancestor.tagName === 'fieldset' && ancestor.disabled) {
          const firstLegend = ancestor.children?.find((child: any) => child.tagName === 'legend');
          if (!firstLegend?.contains(control)) return true;
        }
        ancestor = ancestor.parentElement;
      }
      return false;
    };
    for (const control of controls) {
      const name = control.getAttribute('name');
      if (!name || control.disabled || disabledByFieldset(control)) continue;
      const type = String(control.type ?? '').toLowerCase();
      const isSubmitter = control === submitter;
      if (isSubmitter) {
        if (type !== 'image') append(name, control.value ?? '');
        continue;
      }
      if (['button', 'reset', 'file', 'submit', 'image'].includes(type)) continue;
      if ((type === 'checkbox' || type === 'radio') && !control.checked) continue;
      if (control.tagName === 'select') {
        const selected = control.querySelectorAll('option').filter((option: any) => option.selected && !option.disabled);
        for (const option of selected) append(name, option.value);
      } else {
        const value = control.value == null || control.value === '' && type === 'checkbox' ? 'on' : control.value;
        append(name, value);
      }
    }
    return pairs;
  }

  private historyGet(key: unknown): any {
    if (key === 'length') return browserHistory.entries.length;
    if (key === 'state') return browserHistory.states[browserHistory.index] ?? null;
    throw new Error('Unsupported history property');
  }

  private historyPush(request: Record<string, any>): boolean {
    const state = boundedString(request.state ?? 'null', MAX_DOM_STRING_CHARS);
    JSON.parse(state);
    const input = boundedString(request.url ?? '', 8192);
    const current = this.engine.currentUrl;
    const resolved = input ? resolveAndroidResourceUrl(input, current) : current;
    if (this.originFor(resolved) !== this.originFor(current)) throw new Error('History state URL must stay on the current origin');
    if (request.replace) {
      browserHistory.entries[browserHistory.index] = resolved;
      browserHistory.states[browserHistory.index] = state;
    } else {
      browserHistory.entries.splice(browserHistory.index + 1);
      browserHistory.states.splice(browserHistory.index + 1);
      browserHistory.entries.push(resolved);
      browserHistory.states.push(state);
      browserHistory.index = browserHistory.entries.length - 1;
    }
    this.engine.currentUrl = resolved;
    return true;
  }

  private historyGo(rawDelta: unknown): boolean {
    const delta = Math.max(-1000, Math.min(1000, Math.trunc(Number(rawDelta) || 0)));
    if (delta === 0) return this.navigate(this.engine.currentUrl);
    const index = browserHistory.index + delta;
    if (index < 0 || index >= browserHistory.entries.length) return false;
    browserHistory.index = index;
    return this.navigate(browserHistory.entries[index]);
  }

  private htmlParseBegin(rawLength: unknown): number {
    const expectedChars = Number(rawLength);
    if (!Number.isSafeInteger(expectedChars) || expectedChars < 0 || expectedChars > MAX_HTML_PARSE_CHARS) {
      throw Object.assign(new RangeError('Android DOMParser input is limited to 256 Ki UTF-16 code units'), { name: 'RangeError' });
    }
    if (this.htmlParseTransfers.size >= MAX_HTML_PARSE_TRANSFERS) {
      throw Object.assign(new Error('Android DOMParser already has the maximum number of active transfers'), { name: 'QuotaExceededError' });
    }
    const id = this.nextHtmlParseTransferId++;
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Android DOMParser transfer identifiers are exhausted');
    this.htmlParseTransfers.set(id, { expectedChars, receivedChars: 0, chunks: [] });
    return id;
  }

  private htmlParseChunk(rawId: unknown, rawChunk: unknown): boolean {
    const id = Number(rawId);
    const transfer = this.htmlParseTransfers.get(id);
    const chunk = boundedString(rawChunk, MAX_HTML_PARSE_CHUNK_CHARS);
    if (!transfer || !Number.isSafeInteger(id) || chunk.length === 0 || chunk.length > MAX_HTML_PARSE_CHUNK_CHARS ||
        transfer.receivedChars + chunk.length > transfer.expectedChars) {
      throw new Error('Invalid Android DOMParser input chunk');
    }
    transfer.chunks.push(chunk);
    transfer.receivedChars += chunk.length;
    return true;
  }

  private htmlParseFinish(rawId: unknown): any {
    const id = Number(rawId);
    const transfer = this.htmlParseTransfers.get(id);
    if (!transfer || !Number.isSafeInteger(id) || transfer.receivedChars !== transfer.expectedChars) {
      throw new Error('Android DOMParser input is incomplete');
    }
    this.htmlParseTransfers.delete(id);
    const document = HTMLParser.parseDocument(transfer.chunks.join('')).getDocument();
    const pending = [...document.childNodes];
    let count = 1;
    while (pending.length) {
      const node = pending.pop();
      count++;
      if (count > MAX_PARSED_HTML_NODES) {
        throw Object.assign(new RangeError('Android DOMParser output is limited to 4,096 nodes'), { name: 'QuotaExceededError' });
      }
      for (const child of node.childNodes) pending.push(child);
    }
    return this.value(document);
  }

  private cryptoDigestStart(request: Record<string, any>): number {
    const algorithm = boundedString(request.algorithm, 16).toUpperCase();
    const length = request.length;
    if (!this.isSecureContext()) {
      throw Object.assign(new Error('Web Crypto subtle requires a secure context'), { name: 'SecurityError' });
    }
    if (!CRYPTO_DIGEST_ALGORITHMS.has(algorithm)) {
      throw Object.assign(new Error('Unsupported Web Crypto digest algorithm'), { name: 'NotSupportedError' });
    }
    if (!this.cryptoBridge) throw new Error('Android secure digest provider is unavailable');
    if (!Number.isSafeInteger(length) || length < 0 || length > MAX_CRYPTO_DIGEST_BYTES) {
      throw Object.assign(new Error('Android Web Crypto digest input exceeds 512 KiB'), { name: 'OperationError' });
    }
    if (this.cryptoDigestTransfers.size >= 4) throw new Error('Android Web Crypto digest transfer limit reached');
    const id = this.nextCryptoDigestId++;
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Android Web Crypto digest identifiers are exhausted');
    this.cryptoDigestTransfers.set(id, { algorithm, expectedBytes: length, receivedBytes: 0, chunks: [] });
    return id;
  }

  private cryptoDigestChunk(request: Record<string, any>): boolean {
    const id = Number(request.id);
    const transfer = this.cryptoDigestTransfers.get(id);
    const offset = request.offset;
    const length = request.length;
    const data = boundedString(request.data, Math.ceil(MAX_CRYPTO_DIGEST_CHUNK_BYTES / 3) * 4);
    const expectedLength = Number.isSafeInteger(length) && length > 0
      ? Math.ceil(length / 3) * 4 : -1;
    if (!transfer || !Number.isSafeInteger(offset) || offset !== transfer.receivedBytes ||
        !Number.isSafeInteger(length) || length < 1 || length > MAX_CRYPTO_DIGEST_CHUNK_BYTES ||
        offset + length > transfer.expectedBytes || data.length !== expectedLength ||
        (offset + length < transfer.expectedBytes && (length % 3 !== 0 || data.endsWith('='))) ||
        !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data)) {
      throw new Error('Invalid Android Web Crypto digest data range');
    }
    transfer.chunks.push(data);
    transfer.receivedBytes += length;
    return true;
  }

  private cryptoDigestFinish(rawId: unknown): string {
    const id = Number(rawId);
    const transfer = this.cryptoDigestTransfers.get(id);
    if (!transfer || transfer.receivedBytes !== transfer.expectedBytes) {
      throw new Error('Android Web Crypto digest data is incomplete');
    }
    const encodedInput = transfer.chunks.join('');
    if (encodedInput.length !== Math.ceil(transfer.expectedBytes / 3) * 4) {
      this.cryptoDigestTransfers.delete(id);
      throw new Error('Android Web Crypto digest encoding is incomplete');
    }
    try {
      const encoded = this.cryptoBridge!.digest(transfer.algorithm, encodedInput);
      const outputBytes = transfer.algorithm === 'SHA-1' ? 20 : transfer.algorithm === 'SHA-256' ? 32 : transfer.algorithm === 'SHA-384' ? 48 : 64;
      if (typeof encoded !== 'string' || encoded.length !== Math.ceil(outputBytes / 3) * 4 ||
          !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
        throw new Error('Android secure digest provider returned invalid bytes');
      }
      return encoded;
    } finally {
      this.cryptoDigestTransfers.delete(id);
    }
  }

  private textDecoderCreate(request: Record<string, any>): { id: number; encoding: string } {
    if (typeof request.label !== 'string' || request.label.length > 128) {
      throw new RangeError('Unsupported TextDecoder encoding label');
    }
    const label = request.label;
    if (typeof request.fatal !== 'boolean' || typeof request.ignoreBOM !== 'boolean') {
      throw new TypeError('Invalid Android TextDecoder options');
    }
    let encoding: string;
    let id: number;
    if (this.textDecoderBridge) {
      encoding = this.textDecoderBridge.canonicalize(label, request.fatal, request.ignoreBOM);
      id = nextNativeTextDecoderId++;
    } else {
      const decoder = new TextDecoder(label, { fatal: request.fatal, ignoreBOM: request.ignoreBOM });
      encoding = decoder.encoding;
      id = this.nextTextDecoderId++;
    }
    if (!Number.isSafeInteger(id) || id <= 0 || (this.textDecoderBridge && id > 2_147_483_647)) {
      throw new Error('Android TextDecoder identifiers are exhausted');
    }
    return { id, encoding };
  }

  private textDecoderDecode(request: Record<string, any>): string {
    const id = request.id;
    const label = boundedString(request.label, 128);
    const length = request.length;
    const stream = request.stream;
    if (!Number.isSafeInteger(id) || id <= 0 || typeof request.fatal !== 'boolean' ||
        typeof request.ignoreBOM !== 'boolean' || typeof stream !== 'boolean' ||
        !Number.isSafeInteger(length) || length < 0 ||
        length > Math.min(MAX_TEXT_DECODER_BYTES, MAX_TEXT_DECODER_CHUNK_BYTES)) {
      throw new TypeError('Invalid Android TextDecoder input');
    }
    const bytes = decodeTextDecoderChunk(request.data, length);
    if (this.textDecoderBridge) {
      if (stream && !this.activeNativeTextDecoders.has(id) && this.activeNativeTextDecoders.size >= MAX_TEXT_DECODERS) {
        throw Object.assign(new Error('Android TextDecoder stream limit reached'), { name: 'QuotaExceededError' });
      }
      try {
        const output = this.textDecoderBridge.decode(id, label, request.fatal, request.ignoreBOM,
          String(request.data), length, stream);
        if (stream) this.activeNativeTextDecoders.add(id);
        else this.activeNativeTextDecoders.delete(id);
        return output;
      } catch (error) {
        this.activeNativeTextDecoders.delete(id);
        try { this.textDecoderBridge.release(id); } catch { /* Ignore cleanup errors after decode failure. */ }
        throw error;
      }
    }
    let record = this.textDecoders.get(id);
    if (record && (record.label !== label || record.fatal !== request.fatal || record.ignoreBOM !== request.ignoreBOM)) {
      throw new TypeError('Android TextDecoder stream options changed');
    }
    if (!record) {
      if (stream && this.textDecoders.size >= MAX_TEXT_DECODERS) {
        throw Object.assign(new Error('Android TextDecoder stream limit reached'), { name: 'QuotaExceededError' });
      }
      record = {
        label,
        fatal: request.fatal,
        ignoreBOM: request.ignoreBOM,
        decoder: new TextDecoder(label, { fatal: request.fatal, ignoreBOM: request.ignoreBOM }),
      };
    }
    try {
      const output = record.decoder.decode(bytes, { stream });
      if (stream) this.textDecoders.set(id, record);
      else this.textDecoders.delete(id);
      return output;
    } catch (error) {
      this.textDecoders.delete(id);
      throw error;
    }
  }

  private textDecoderRelease(id: number): boolean {
    this.textDecoders.delete(id);
    if (!this.activeNativeTextDecoders.delete(id)) return false;
    this.textDecoderBridge?.release(id);
    return true;
  }

  private imageDecodeBegin(request: Record<string, any>): number {
    const length = request.length;
    if (!this.imageDecodeBridge || !Number.isSafeInteger(length) || length < 1 || length > MAX_IMAGE_DECODE_BYTES) {
      throw Object.assign(new RangeError('Android Blob image decode is unavailable or exceeds the 512 KiB input limit'), { name: 'QuotaExceededError' });
    }
    if (this.imageDecodeTransfers.size >= MAX_IMAGE_DECODE_TRANSFERS) {
      throw Object.assign(new RangeError('Android page image decode transfer limit reached'), { name: 'QuotaExceededError' });
    }
    const id = this.nextImageDecodeId++;
    const keyId = nextAndroidImageDecodeKey++;
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(keyId) || keyId <= 0) {
      throw new Error('Android image decode identifiers are exhausted');
    }
    const contentType = boundedString(request.contentType ?? '', 256).toLowerCase();
    if (contentType.includes('svg')) throw Object.assign(new Error('Android Blob image decode does not support SVG'), { name: 'NotSupportedError' });
    const key = `blob:${this.origin}/android-image-${keyId}`;
    this.imageDecodeTransfers.set(id, { expectedLength: length, receivedLength: 0, contentType, key, chunks: [] });
    this.recordImageDecodeDiagnostic({ stage: 'begin', inputLength: length, receivedLength: 0, nativeStatus: null, responseLength: null, outcome: 'active' });
    return id;
  }

  private imageDecodeChunk(request: Record<string, any>): boolean {
    const id = Number(request.id);
    const transfer = this.imageDecodeTransfers.get(id);
    const offset = Number(request.offset), length = Number(request.length);
    const data = boundedString(request.data, Math.ceil(MAX_IMAGE_DECODE_CHUNK_BYTES / 3) * 4);
    const nextLength = transfer ? transfer.receivedLength + length : -1;
    if (!transfer || transfer.nativeId !== undefined || !Number.isSafeInteger(offset) || offset !== transfer.receivedLength ||
        !Number.isSafeInteger(length) || length < 1 || length > MAX_IMAGE_DECODE_CHUNK_BYTES || nextLength > transfer.expectedLength ||
        data.length !== Math.ceil(length / 3) * 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data) ||
        (nextLength < transfer.expectedLength && data.includes('='))) {
      throw new Error('Invalid Android Blob image data range');
    }
    transfer.chunks.push(data);
    transfer.receivedLength = nextLength;
    this.recordImageDecodeDiagnostic({ stage: 'chunk', inputLength: transfer.expectedLength, receivedLength: nextLength, nativeStatus: null, responseLength: null, outcome: 'accepted' });
    return true;
  }

  private imageDecodeFinish(rawId: unknown): boolean {
    const id = Number(rawId);
    const transfer = this.imageDecodeTransfers.get(id);
    if (!transfer || transfer.nativeId !== undefined || transfer.receivedLength !== transfer.expectedLength) {
      throw new Error('Android Blob image data is incomplete');
    }
    const dataBase64 = transfer.chunks.join('');
    if (dataBase64.length !== Math.ceil(transfer.expectedLength / 3) * 4 ||
        !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(dataBase64)) {
      this.imageDecodeTransfers.delete(id);
      throw new Error('Android Blob image data has invalid Base64 encoding');
    }
    try {
      const nativeId = this.imageDecodeBridge!.start(transfer.key, transfer.contentType, dataBase64, transfer.expectedLength);
      if (!Number.isSafeInteger(nativeId) || nativeId <= 0) throw new Error('Android returned an invalid image decode identifier');
      transfer.nativeId = nativeId;
      transfer.chunks = [];
      this.recordImageDecodeDiagnostic({ stage: 'native-request', inputLength: transfer.expectedLength, receivedLength: transfer.receivedLength, nativeStatus: null, responseLength: null, outcome: 'started' });
      return true;
    } catch (error) {
      const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      this.recordImageDecodeDiagnostic({ stage: 'native-request', inputLength: transfer.expectedLength,
        receivedLength: transfer.receivedLength, nativeStatus: null, responseLength: null,
        outcome: `failed:${boundedString(detail, 160)}` });
      this.imageDecodeTransfers.delete(id);
      throw error;
    }
  }

  private imageDecodePoll(rawId: unknown): Record<string, any> | null {
    const id = Number(rawId);
    const transfer = this.imageDecodeTransfers.get(id);
    if (!transfer || transfer.nativeId === undefined || !this.imageDecodeBridge) throw new Error('Android Blob image decode identifier is unknown or expired');
    const response = this.imageDecodeBridge.poll(transfer.nativeId);
    if (response === null) {
      this.recordImageDecodeDiagnostic({ stage: 'poll', inputLength: transfer.expectedLength, receivedLength: transfer.receivedLength, nativeStatus: null, responseLength: null, outcome: 'pending' });
      return null;
    }
    this.imageDecodeTransfers.delete(id);
    if (isRecord(response) && typeof response.__auroraError === 'string') {
      this.recordImageDecodeDiagnostic({ stage: 'poll', inputLength: transfer.expectedLength, receivedLength: transfer.receivedLength, nativeStatus: null, responseLength: null, outcome: 'native-error' });
      throw new Error(boundedString(response.__auroraError, 512));
    }
    if (!isRecord(response) || response.status < 200 || response.status >= 300 || typeof response.body !== 'string') {
      this.recordImageDecodeDiagnostic({ stage: 'poll', inputLength: transfer.expectedLength, receivedLength: transfer.receivedLength,
        nativeStatus: isRecord(response) && Number.isFinite(response.status) ? Number(response.status) : null,
        responseLength: isRecord(response) && typeof response.body === 'string' ? response.body.length : null, outcome: 'invalid-response' });
      throw new Error('Android could not decode the Blob image');
    }
    this.recordImageDecodeDiagnostic({ stage: 'poll', inputLength: transfer.expectedLength, receivedLength: transfer.receivedLength,
      nativeStatus: Number(response.status), responseLength: response.body.length, outcome: 'response-ok' });
    let descriptor: any;
    try { descriptor = JSON.parse(response.body); } catch { throw new Error('Android returned an invalid Blob image descriptor'); }
    if (!isRecord(descriptor) || typeof descriptor.id !== 'string' || !/^[0-9a-f]{64}$/.test(descriptor.id) ||
        !Number.isSafeInteger(descriptor.width) || descriptor.width < 1 || !Number.isSafeInteger(descriptor.height) || descriptor.height < 1 ||
        descriptor.width * descriptor.height > 1_250_000) {
      throw new Error('Android returned an invalid Blob image descriptor');
    }
    return descriptor;
  }

  imageDecodeDiagnostics(): Array<{ stage: string; inputLength: number; receivedLength: number; nativeStatus: number | null; responseLength: number | null; outcome: string }> {
    return this.recentImageDecodeDiagnostics.slice(-8).map(item => ({ ...item }));
  }

  private recordImageDecodeDiagnostic(item: { stage: string; inputLength: number; receivedLength: number; nativeStatus: number | null; responseLength: number | null; outcome: string }): void {
    this.recentImageDecodeDiagnostics.push(item);
    if (this.recentImageDecodeDiagnostics.length > 32) this.recentImageDecodeDiagnostics.shift();
  }

  private imageDecodeRelease(rawId: unknown): boolean {
    const id = Number(rawId);
    const transfer = this.imageDecodeTransfers.get(id);
    if (!transfer) return false;
    this.imageDecodeTransfers.delete(id);
    if (transfer.nativeId !== undefined) {
      try { this.imageDecodeBridge?.cancel(transfer.nativeId); } catch { /* Page teardown cancellation is best effort. */ }
    }
    transfer.chunks.length = 0;
    return true;
  }

  private fetchStart(request: Record<string, any>): number {
    if (!this.fetchBridge) throw new Error('Android page fetch is unavailable');
    if (this.fetchRequests.size >= MAX_FETCHES) throw new Error('Android page fetch limit reached');
    const url = resolveAndroidResourceUrl(boundedString(request.url, 8192), this.engine.currentUrl);
    if (!/^https?:\/\//i.test(url)) throw new Error('Android page fetch only accepts HTTP(S) URLs');
    const mode = ['cors', 'no-cors', 'same-origin'].includes(request.mode) ? request.mode : 'cors';
    const redirect = request.redirect === 'manual' ? 'manual' : request.redirect === 'follow' || request.redirect == null ? 'follow' : '';
    if (!redirect) throw new Error('Unsupported Android page fetch redirect mode');
    const method = boundedString(request.method || 'GET', 16).toUpperCase();
    if (!['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS'].includes(method)) throw new Error('Unsupported Android page fetch method');
    const headers: Record<string, string> = {};
    if (request.headers !== undefined && !isRecord(request.headers)) throw new Error('Invalid Android page fetch headers');
    for (const [rawName, rawValue] of Object.entries(request.headers ?? {}).slice(0, 32)) {
      const name = boundedString(rawName, 128).toLowerCase();
      const value = boundedString(rawValue, 2048).trim();
      if (!/^[!#$%&'*+.^_`|~0-9a-z-]+$/.test(name) || /[\r\n\0]/.test(value)) throw new Error('Invalid Android page fetch header');
      if (['cookie', 'cookie2', 'host', 'origin', 'content-length', 'connection', 'transfer-encoding', 'accept-encoding'].includes(name) || name.startsWith('proxy-')) {
        throw new Error('Android page fetch blocks a privileged request header');
      }
      headers[name] = value;
    }
    const hasBody = !!request.hasBody;
    const expectedRequestLength = Number(request.bodyLength);
    if (!Number.isSafeInteger(expectedRequestLength) || expectedRequestLength < 0 || expectedRequestLength > MAX_FETCH_BODY_BYTES ||
        (!hasBody && expectedRequestLength !== 0)) {
      throw new Error('Android page fetch request body exceeds the 512 KiB guest limit');
    }
    const expectedRequestEncodedLength = Math.ceil(expectedRequestLength / 3) * 4;
    if ((method === 'GET' || method === 'HEAD') && hasBody) throw new Error('GET and HEAD requests cannot have a body');
    const origin = this.originFor(url);
    if (mode === 'same-origin' && origin !== this.origin) throw new Error('Fetch mode same-origin blocked a cross-origin request');
    if (origin !== this.origin && mode === 'no-cors') {
      const contentType = (headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase();
      const simpleMethod = method === 'GET' || method === 'HEAD' || method === 'POST';
      const simpleHeaders = Object.entries(headers).every(([name, value]) => {
        if (['accept', 'accept-language', 'content-language'].includes(name)) return value.length <= 128;
        return name === 'content-type' && ['application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain'].includes(contentType) && value.length <= 128;
      });
      if (!simpleMethod || !simpleHeaders) throw new Error('no-cors fetch requires a CORS-safelisted method and headers');
    }
    const options = JSON.stringify({ origin: this.origin, headers, hasBody, bodyLength: expectedRequestLength });
    if (options.length > 16 * 1024) throw new Error('Android page fetch request metadata exceeds the 16 KiB limit');
    const id = this.nextFetchId++;
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Android page fetch identifiers are exhausted');
    const record: AndroidFetchRecord = {
      url, mode, origin, method, redirect, headers, requestBodyBase64: '', expectedRequestLength,
      expectedRequestEncodedLength, hasRequestBody: hasBody,
    };
    this.fetchRequests.set(id, record);
    if (!hasBody) {
      try { this.startNativeFetch(id, record); }
      catch (error) { this.fetchRequests.delete(id); throw error; }
    }
    return id;
  }

  private fetchWrite(request: Record<string, any>): boolean {
    const id = Number(request.id);
    const record = this.fetchRequests.get(id);
    if (!record || !record.hasRequestBody || record.nativeId !== undefined) throw new Error('Android page fetch request body is not open');
    const offset = Number(request.offset);
    const chunk = boundedString(request.chunk, MAX_FETCH_REQUEST_CHUNK_CHARS);
    if (!Number.isSafeInteger(offset) || offset !== record.requestBodyBase64.length || offset % 4 !== 0 ||
        chunk.length === 0 || chunk.length % 4 !== 0 ||
        record.requestBodyBase64.length + chunk.length > record.expectedRequestEncodedLength ||
        !/^[A-Za-z0-9+/]*={0,2}$/.test(chunk)) {
      throw new Error('Invalid Android page fetch request body range');
    }
    record.requestBodyBase64 += chunk;
    return true;
  }

  private fetchCommit(rawId: unknown): boolean {
    const id = Number(rawId);
    const record = this.fetchRequests.get(id);
    if (!record || !record.hasRequestBody || record.nativeId !== undefined ||
        record.requestBodyBase64.length !== record.expectedRequestEncodedLength) {
      throw new Error('Android page fetch request body is incomplete');
    }
    const bodyPaddingValid = record.requestBodyBase64.endsWith('==')
      ? record.expectedRequestLength % 3 === 1
      : record.requestBodyBase64.endsWith('=') ? record.expectedRequestLength % 3 === 2 : record.expectedRequestLength % 3 === 0;
    if (!bodyPaddingValid || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(record.requestBodyBase64)) {
      this.fetchRequests.delete(id);
      throw new Error('Android page fetch request body has invalid binary encoding');
    }
    try { this.startNativeFetch(id, record); }
    catch (error) { this.fetchRequests.delete(id); throw error; }
    return true;
  }

  private startNativeFetch(id: number, record: AndroidFetchRecord): void {
    if (!this.fetchBridge) throw new Error('Android page fetch is unavailable');
    const options = JSON.stringify({ origin: this.origin, headers: record.headers,
      hasBody: record.hasRequestBody, bodyLength: record.expectedRequestLength,
      bodyBase64: record.hasRequestBody ? record.requestBodyBase64 : null, redirect: record.redirect });
    const nativeId = this.fetchBridge.start(record.url, record.method, options);
    if (!Number.isSafeInteger(nativeId) || nativeId <= 0 || [...this.fetchRequests.values()].some(item => item.nativeId === nativeId)) {
      try { this.fetchBridge.cancel(nativeId); } catch { /* Ignore invalid host handles. */ }
      this.fetchRequests.delete(id);
      throw new Error('Android returned an invalid page fetch identifier');
    }
    record.nativeId = nativeId;
  }

  private fetchPoll(rawId: unknown): Record<string, any> | null {
    const id = Number(rawId);
    const pending = this.fetchRequests.get(id);
    if (!pending || !this.fetchBridge) throw new Error('Android page fetch identifier is unknown or expired');
    if (pending.nativeId === undefined) throw new Error('Android page fetch request body has not been committed');
    const response = this.fetchBridge.poll(pending.nativeId);
    if (response === null) return null;
    if (isRecord(response) && typeof response.__auroraError === 'string') {
      this.fetchRequests.delete(id);
      throw new Error(boundedString(response.__auroraError, 512));
    }
    if (!isRecord(response) || !isRecord(response.headers) || !Number.isFinite(response.status)) {
      this.fetchRequests.delete(id);
      throw new Error('Android returned an invalid page fetch response');
    }
    if (response.type === 'opaqueredirect') {
      pending.bodyBase64 = '';
      pending.response = { id, status: 0, statusText: '', url: '', redirected: false, type: 'opaqueredirect', headers: {}, length: 0, encodedLength: 0 };
      return pending.response;
    }
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(response.headers).slice(0, 128)) {
      headers[String(name).toLowerCase().slice(0, 128)] = boundedString(value, 8192);
    }
    const responseUrl = boundedString(response.url || pending.url, 8192);
    const crossOrigin = this.originFor(responseUrl) !== this.origin;
    if (pending.mode === 'same-origin' && crossOrigin) {
      this.fetchRequests.delete(id);
      throw new Error('Fetch mode same-origin blocked a cross-origin redirect');
    }
    if (crossOrigin && pending.mode === 'cors') {
      const allowedOrigin = headers['access-control-allow-origin'];
      if (allowedOrigin !== '*' && allowedOrigin !== this.origin) {
        this.fetchRequests.delete(id);
        throw new Error('Fetch failed its cross-origin response check');
      }
      const exposed = new Set((headers['access-control-expose-headers'] ?? '').split(',').map(name => name.trim().toLowerCase()).filter(Boolean));
      const safelisted = new Set(['cache-control', 'content-language', 'content-length', 'content-type', 'expires', 'last-modified', 'pragma']);
      for (const name of Object.keys(headers)) {
        if (!safelisted.has(name) && !exposed.has(name)) delete headers[name];
      }
    }
    if (crossOrigin && pending.mode === 'no-cors') {
      pending.bodyBase64 = '';
      pending.response = { id, status: 0, statusText: '', url: '', redirected: false, type: 'opaque', headers: {}, length: 0, encodedLength: 0 };
      return pending.response;
    }
    const bodyBase64 = response.bodyBase64;
    const bodyLength = Number(response.bodyLength);
    const encodedLength = Math.ceil(bodyLength / 3) * 4;
    const bodyPaddingValid = typeof bodyBase64 === 'string' && (bodyBase64.endsWith('==')
      ? bodyLength % 3 === 1
      : bodyBase64.endsWith('=') ? bodyLength % 3 === 2 : bodyLength % 3 === 0);
    if (typeof bodyBase64 !== 'string' || !Number.isSafeInteger(bodyLength) || bodyLength < 0 ||
        bodyLength > MAX_FETCH_BODY_BYTES || bodyBase64.length > MAX_FETCH_BODY_BASE64_CHARS ||
        bodyBase64.length !== encodedLength || !bodyPaddingValid ||
        !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(bodyBase64)) {
      this.fetchRequests.delete(id);
      throw new Error('Android returned an invalid or oversized binary page fetch response');
    }
    pending.bodyBase64 = bodyBase64;
    pending.response = {
      id,
      status: Math.trunc(Number(response.status)),
      statusText: boundedString(response.statusText, 256),
      url: responseUrl,
      redirected: !!response.redirected,
      type: crossOrigin ? 'cors' : 'basic',
      headers,
      length: bodyLength,
      encodedLength,
    };
    return pending.response;
  }

  private fetchRead(request: Record<string, any>): string {
    const id = Number(request.id);
    const record = this.fetchRequests.get(id);
    if (!record?.response || typeof record.bodyBase64 !== 'string') throw new Error('Page fetch body is not ready');
    const offset = Number(request.offset), length = Number(request.length);
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 0 || length > MAX_FETCH_CHUNK_CHARS) {
      throw new Error('Invalid page fetch body range');
    }
    return record.bodyBase64.slice(offset, offset + length);
  }

  private fetchRelease(rawId: unknown): boolean {
    const id = Number(rawId);
    const record = this.fetchRequests.get(id);
    const existed = this.fetchRequests.delete(id);
    if (record?.nativeId !== undefined) {
      try { this.fetchBridge?.cancel(record.nativeId); } catch { /* Cleanup should not mask page completion. */ }
    }
    return existed;
  }

  private navigate(rawUrl: unknown): boolean {
    const target = boundedString(rawUrl, 8192);
    const base = /^https?:\/\//i.test(this.engine.currentUrl) ? this.engine.currentUrl : 'https://aurora.invalid/';
    const resolved = resolveAndroidResourceUrl(target, base);
    if (!/^https?:\/\//i.test(resolved)) throw new Error('Android page navigation only accepts HTTP and HTTPS URLs');
    this.engine.navigate(resolved);
    return true;
  }

  private urlParts(input: string): Record<string, string> {
    const href = /^(?:https?:\/\/|blob:)/i.test(input) ? input : 'about:blank';
    const match = /^([a-z][a-z0-9+.-]*:)(?:\/\/([^/?#]*))?([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/i.exec(href);
    if (!match) return { href, origin: 'null', protocol: '', host: '', hostname: '', port: '', pathname: '', search: '', hash: '' };
    const protocol = match[1].toLowerCase();
    const authority = match[2] ?? '';
    const hostPart = authority.slice(authority.lastIndexOf('@') + 1);
    let hostname = hostPart;
    let port = '';
    if (hostPart.startsWith('[')) {
      const close = hostPart.indexOf(']');
      if (close >= 0) { hostname = hostPart.slice(0, close + 1); port = hostPart.slice(close + 1).replace(/^:/, ''); }
    } else {
      const colon = hostPart.lastIndexOf(':');
      if (colon > 0 && /^\d+$/.test(hostPart.slice(colon + 1))) { hostname = hostPart.slice(0, colon); port = hostPart.slice(colon + 1); }
    }
    if ((protocol === 'https:' && port === '443') || (protocol === 'http:' && port === '80')) port = '';
    const host = hostname + (port ? ':' + port : '');
    const path = match[3] || (authority ? '/' : '');
    return {
      href: protocol + (authority ? '//' + host : '') + path + (match[4] ? '?' + match[4] : '') + (match[5] ? '#' + match[5] : ''),
      origin: authority ? protocol + '//' + host : 'null', protocol, host, hostname, port,
      pathname: path, search: match[4] ? '?' + match[4] : '', hash: match[5] ? '#' + match[5] : '',
    };
  }

  private isSecureContext(): boolean {
    const parts = this.urlParts(this.engine.currentUrl || 'about:blank');
    const protocol = parts.protocol.toLowerCase();
    const host = parts.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
    if (protocol === 'https:' || protocol === 'wss:') return true;
    if (protocol !== 'http:') return false;
    if (host === 'localhost' || host.endsWith('.localhost') || host === '::1') return true;
    const octets = host.split('.');
    return octets.length === 4 && Number(octets[0]) === 127 &&
      octets.every(octet => /^\d{1,3}$/.test(octet) && Number(octet) <= 255);
  }

  private originFor(input: string): string {
    return this.urlParts(input).origin.toLowerCase();
  }

  private storage(kind: unknown): Map<string, string> {
    if (kind === 'session') {
      if (this.origin === 'null') {
        const error = new Error('sessionStorage is unavailable for this opaque origin');
        error.name = 'SecurityError';
        throw error;
      }
      let area = sessionStorageByOrigin.get(this.origin);
      if (!area) {
        if (sessionStorageByOrigin.size >= 256) {
          const oldestOrigin = sessionStorageByOrigin.keys().next().value!;
          const oldestArea = sessionStorageByOrigin.get(oldestOrigin);
          if (oldestArea) for (const [key, value] of oldestArea) sessionStorageChars -= key.length + value.length;
          sessionStorageByOrigin.delete(oldestOrigin);
        }
        area = new Map();
        sessionStorageByOrigin.set(this.origin, area);
      }
      return area;
    }
    if (kind !== 'local') throw new Error('Unsupported Android storage area');
    if (this.storageBridge) {
      let area = this.localStorageAreasByOrigin.get(this.origin);
      if (!area) {
        area = new Map();
        let size = 0;
        let offset = 0;
        for (let pageIndex = 0; pageIndex < 1024 && offset < 4096; pageIndex++) {
          const page = this.storageBridge.load(this.origin, offset);
          if (!page || !Array.isArray(page.entries)) break;
          for (const entry of page.entries) {
            if (!Array.isArray(entry) || typeof entry[0] !== 'string' || typeof entry[1] !== 'string') continue;
            const key = boundedString(entry[0], 8192);
            const value = boundedString(entry[1], MAX_DOM_STRING_CHARS);
            const nextSize = size + key.length + value.length;
            if (area.has(key) || nextSize > MAX_STORAGE_CHARS || area.size >= 4096) continue;
            area.set(key, value);
            size = nextSize;
          }
          const nextOffset = Number(page.nextOffset);
          if (page.done || !Number.isSafeInteger(nextOffset) || nextOffset <= offset || nextOffset > 4096) break;
          offset = nextOffset;
        }
        this.localStorageAreasByOrigin.set(this.origin, area);
      }
      return area;
    }
    let area = localStorageByOrigin.get(this.origin);
    if (!area) {
      if (localStorageByOrigin.size >= 256) localStorageByOrigin.delete(localStorageByOrigin.keys().next().value!);
      area = new Map();
      localStorageByOrigin.set(this.origin, area);
    }
    return area;
  }

  private setStorage(request: Record<string, any>): boolean {
    const key = boundedString(request.key, 8192);
    const value = boundedString(request.value, MAX_DOM_STRING_CHARS);
    const area = this.storage(request.kind);
    let size = 0;
    for (const [currentKey, currentValue] of area) size += currentKey.length + currentValue.length;
    const previousValue = area.get(key);
    if (previousValue !== undefined) size -= key.length + previousValue.length;
    size += key.length + value.length;
    const nextSessionChars = request.kind === 'session'
      ? sessionStorageChars - (previousValue === undefined ? 0 : key.length + previousValue.length) + key.length + value.length
      : sessionStorageChars;
    if (area.size + (previousValue === undefined ? 1 : 0) > 4096 || size > MAX_STORAGE_CHARS ||
        (request.kind === 'session' && nextSessionChars > MAX_STORAGE_CHARS)) {
      throw new Error('Android origin storage quota exceeded');
    }
    if (request.kind === 'local') this.storageBridge?.set(this.origin, key, value);
    area.set(key, value);
    if (request.kind === 'session') sessionStorageChars = nextSessionChars;
    return true;
  }

  private removeStorage(request: Record<string, any>): boolean {
    const key = boundedString(request.key, 8192);
    const area = this.storage(request.kind);
    if (!area.has(key)) return false;
    if (request.kind === 'local') this.storageBridge?.remove(this.origin, key);
    if (request.kind === 'session') sessionStorageChars -= key.length + area.get(key)!.length;
    return area.delete(key);
  }

  private clearStorage(request: Record<string, any>): boolean {
    const area = this.storage(request.kind);
    if (request.kind === 'local') this.storageBridge?.clear(this.origin);
    if (request.kind === 'session') {
      for (const [key, value] of area) sessionStorageChars -= key.length + value.length;
    }
    area.clear();
    return true;
  }

  private createObserver(): number {
    if (this.mutationObservers.size >= 128) throw new Error('Android mutation observer limit reached');
    let guestId = 0;
    const observerId = createMutationObserver(records => {
      if (this.disposed || !this.mutationObservers.has(guestId)) return;
      const payload = { id: guestId, records: records.slice(0, MAX_QUERY_RESULTS).map(record => ({
        type: record.type,
        target: { __auroraNode: this.remember(record.target) },
        addedNodes: record.addedNodes.slice(0, MAX_QUERY_RESULTS).map(node => ({ __auroraNode: this.remember(node) })),
        removedNodes: record.removedNodes.slice(0, MAX_QUERY_RESULTS).map(node => ({ __auroraNode: this.remember(node) })),
        previousSibling: record.previousSibling ? { __auroraNode: this.remember(record.previousSibling) } : null,
        nextSibling: record.nextSibling ? { __auroraNode: this.remember(record.nextSibling) } : null,
        attributeName: record.attributeName,
        attributeNamespace: record.attributeNamespace,
        oldValue: record.oldValue,
      })) };
      this.evaluateGuest('globalThis.__auroraDeliverMutation(' + JSON.stringify(payload) + ')', '<MutationObserver>');
    });
    guestId = observerId;
    this.mutationObservers.set(guestId, observerId);
    return guestId;
  }

  private observe(request: Record<string, any>): boolean {
    const observerId = this.mutationObservers.get(Number(request.id));
    const target = this.decode(request.target);
    if (!observerId || !isDomNode(target) || !isRecord(request.options)) throw new Error('Invalid MutationObserver target or options');
    const options = request.options;
    const filter = Array.isArray(options.attributeFilter) ? options.attributeFilter.slice(0, 128).map(value => boundedString(value, 128)) : undefined;
    return observeMutations(observerId, target, {
      childList: !!options.childList,
      attributes: !!options.attributes,
      characterData: !!options.characterData,
      subtree: !!options.subtree,
      attributeOldValue: !!options.attributeOldValue,
      characterDataOldValue: !!options.characterDataOldValue,
      attributeFilter: filter,
    });
  }

  private disconnectObserver(id: unknown): boolean {
    const observerId = this.mutationObservers.get(Number(id));
    if (!observerId) return false;
    disconnectMutationObserver(observerId);
    return true;
  }

  private takeObserverRecords(id: unknown): any[] {
    const observerId = this.mutationObservers.get(Number(id));
    if (!observerId) return [];
    return takeMutationRecords(observerId).slice(0, MAX_QUERY_RESULTS).map(record => ({
      type: record.type,
      target: { __auroraNode: this.remember(record.target) },
      addedNodes: record.addedNodes.slice(0, MAX_QUERY_RESULTS).map(node => ({ __auroraNode: this.remember(node) })),
      removedNodes: record.removedNodes.slice(0, MAX_QUERY_RESULTS).map(node => ({ __auroraNode: this.remember(node) })),
      previousSibling: record.previousSibling ? { __auroraNode: this.remember(record.previousSibling) } : null,
      nextSibling: record.nextSibling ? { __auroraNode: this.remember(record.nextSibling) } : null,
      attributeName: record.attributeName,
      attributeNamespace: record.attributeNamespace,
      oldValue: record.oldValue,
    }));
  }

  private computedStyle(id: unknown, key: unknown): string {
    const node = this.node(id);
    if (node.nodeType !== 1 || typeof key !== 'string' || key.length > 256) throw new Error('Invalid computed style request');
    const info = this.engine.getComputedStyleInfo(node);
    const property = cssName(key);
    const reported = info?.computed?.[property] ?? info?.computed?.[key];
    if (reported !== undefined && reported !== null) return String(reported);
    const computed = node._computedStyle;
    return typeof computed?.get === 'function' ? String(computed.get(property) ?? '') : '';
  }

  private console(request: Record<string, any>): boolean {
    const level = ['log', 'info', 'warn', 'error', 'debug'].includes(request.level) ? request.level : 'log';
    const args = Array.isArray(request.args) ? request.args.slice(0, 32).map(value => String(value).slice(0, 4096)) : [];
    this.consoleSink(level === 'debug' ? 'log' : level, args);
    return true;
  }
}

export function createAndroidGuestRuntime(
  engine: RenderEngine,
  nativeEval: GuestEval,
  nativeDispose: GuestDispose,
  scheduler: SchedulerBackend,
  fetchBridge?: AndroidFetchBridge,
  nativePixelReadback?: CanvasPixelReadback,
  fontBridge?: AndroidFontBridge,
  cryptoBridge?: AndroidCryptoBridge,
  textDecoderBridge?: AndroidTextDecoderBridge,
  imageDecodeBridge?: AndroidImageDecodeBridge,
  stylesheetTextLoader?: AndroidStylesheetTextLoader,
  storageBridge?: AndroidStorageBridge,
): AndroidGuestScriptRuntime {
  return new AndroidGuestScriptRuntime(engine, nativeEval, nativeDispose, scheduler, fetchBridge, nativePixelReadback, fontBridge, cryptoBridge, textDecoderBridge, imageDecodeBridge, stylesheetTextLoader, storageBridge);
}
