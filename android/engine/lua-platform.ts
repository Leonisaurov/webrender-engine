import { androidHttpOrigin, resolveAndroidResourceUrl } from './http-origin';
import { storagePersistencePrefix, type StorageBackend } from '../../src/engine/scripting/storage';

/** UTF-8 primitives needed by the shared Lua runtime on a bare QuickJS host.
 * This is an internal platform fallback, not a page-side API implementation. */
function encodeUtf8(value: string): Uint8Array {
  let length = 0;
  for (const ch of value) {
    const code = ch.codePointAt(0)!;
    length += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const ch of value) {
    let code = ch.codePointAt(0)!;
    if (code >= 0xd800 && code <= 0xdfff) code = 0xfffd;
    if (code < 0x80) bytes[offset++] = code;
    else if (code < 0x800) {
      bytes[offset++] = 0xc0 | (code >> 6);
      bytes[offset++] = 0x80 | (code & 63);
    } else if (code < 0x10000) {
      bytes[offset++] = 0xe0 | (code >> 12);
      bytes[offset++] = 0x80 | ((code >> 6) & 63);
      bytes[offset++] = 0x80 | (code & 63);
    } else {
      bytes[offset++] = 0xf0 | (code >> 18);
      bytes[offset++] = 0x80 | ((code >> 12) & 63);
      bytes[offset++] = 0x80 | ((code >> 6) & 63);
      bytes[offset++] = 0x80 | (code & 63);
    }
  }
  return bytes;
}

function decodeUtf8(bytes: Uint8Array): string {
  const units: number[] = [];
  let result = '';
  const flush = () => { if (units.length) { result += String.fromCharCode(...units); units.length = 0; } };
  const push = (code: number) => {
    if (code <= 0xffff) units.push(code);
    else { code -= 0x10000; units.push(0xd800 | (code >> 10), 0xdc00 | (code & 1023)); }
    if (units.length >= 4096) flush();
  };
  let i = 0;
  while (i < bytes.length) {
    const first = bytes[i++];
    if (first < 0x80) { push(first); continue; }
    const needed = first >= 0xc2 && first <= 0xdf ? 1 :
      first >= 0xe0 && first <= 0xef ? 2 :
      first >= 0xf0 && first <= 0xf4 ? 3 : 0;
    if (!needed) { push(0xfffd); continue; }
    let code = first & (0x7f >> (needed + 1));
    let valid = true;
    for (let n = 0; n < needed; n++) {
      const b = bytes[i];
      if (i >= bytes.length || (b & 0xc0) !== 0x80 ||
          (n === 0 && ((first === 0xe0 && b < 0xa0) || (first === 0xed && b >= 0xa0) ||
            (first === 0xf0 && b < 0x90) || (first === 0xf4 && b >= 0x90)))) {
        valid = false; break;
      }
      i++; code = (code << 6) | (b & 63);
    }
    push(valid ? code : 0xfffd);
  }
  flush();
  return result;
}

class AndroidHostTextEncoder {
  encode(value = ''): Uint8Array { return encodeUtf8(String(value)); }
}
class AndroidHostTextDecoder {
  decode(input?: ArrayBuffer | ArrayBufferView): string {
    const bytes = input === undefined ? new Uint8Array() :
      ArrayBuffer.isView(input) ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength) : new Uint8Array(input);
    return decodeUtf8(bytes).replace(/^\uFEFF/, '');
  }
}

function formDecode(input: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < input.length;) {
    if (input[i] === '+') { bytes.push(32); i++; continue; }
    if (input[i] === '%' && /^[\da-f]{2}$/i.test(input.slice(i + 1, i + 3))) {
      bytes.push(parseInt(input.slice(i + 1, i + 3), 16)); i += 3; continue;
    }
    const ch = String.fromCodePoint(input.codePointAt(i)!);
    bytes.push(...encodeUtf8(ch)); i += ch.length;
  }
  return decodeUtf8(Uint8Array.from(bytes));
}
function formEncode(input: string): string {
  return encodeURIComponent(decodeUtf8(encodeUtf8(input))).replace(/[!'()~]/g,
    ch => '%' + ch.charCodeAt(0).toString(16).toUpperCase()).replace(/%20/g, '+');
}

class AndroidHostSearchParams {
  private pairs: [string, string][] = [];
  changed?: () => void;
  constructor(init = '') { this.reset(String(init)); }
  reset(init: string): void {
    this.pairs = [];
    for (const part of init.replace(/^\?/, '').split('&')) {
      if (!part) continue;
      const at = part.indexOf('=');
      this.pairs.push([formDecode(at < 0 ? part : part.slice(0, at)), formDecode(at < 0 ? '' : part.slice(at + 1))]);
    }
  }
  get size(): number { return this.pairs.length; }
  append(key: string, value: string): void { this.pairs.push([String(key), String(value)]); this.changed?.(); }
  set(key: string, value: string): void {
    key = String(key);
    const idx = this.pairs.findIndex(pair => pair[0] === key);
    this.pairs = this.pairs.filter(pair => pair[0] !== key);
    this.pairs.splice(idx < 0 ? this.pairs.length : idx, 0, [key, String(value)]);
    this.changed?.();
  }
  get(key: string): string | null { return this.pairs.find(pair => pair[0] === String(key))?.[1] ?? null; }
  getAll(key: string): string[] { return this.pairs.filter(pair => pair[0] === String(key)).map(pair => pair[1]); }
  has(key: string): boolean { return this.pairs.some(pair => pair[0] === String(key)); }
  delete(key: string): void { this.pairs = this.pairs.filter(pair => pair[0] !== String(key)); this.changed?.(); }
  sort(): void { this.pairs.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0); this.changed?.(); }
  forEach(callback: (value: string, key: string) => void, thisArg?: unknown): void {
    for (const [key, value] of this.pairs) callback.call(thisArg, value, key);
  }
  *entries(): IterableIterator<[string, string]> { for (const pair of this.pairs) yield [...pair]; }
  *keys(): IterableIterator<string> { for (const [key] of this.pairs) yield key; }
  *values(): IterableIterator<string> { for (const [, value] of this.pairs) yield value; }
  [Symbol.iterator](): IterableIterator<[string, string]> { return this.entries(); }
  toString(): string { return this.pairs.map(([key, value]) => `${formEncode(key)}=${formEncode(value)}`).join('&'); }
}

/** Same deliberately bounded HTTP(S) URL policy as the existing Android
 * origin/resource bridge. Opaque schemes remain opaque; never invent an origin. */
class AndroidHostURL {
  private scheme = '';
  private authority = '';
  private path = '';
  private query = '';
  private fragment = '';
  readonly searchParams = new AndroidHostSearchParams();

  constructor(input: string, base?: string) {
    this.parse(String(input), base === undefined ? undefined : String(base));
    this.searchParams.changed = () => { this.query = this.searchParams.toString(); };
  }
  private parse(input: string, base?: string): void {
    if (input.length > 1_000_000) throw new TypeError('URL input too long');
    const resolved = base === undefined ? input.trim() :
      input.trim() === '' ? String(base).split('#')[0] : resolveAndroidResourceUrl(input, base);
    const match = /^([a-z][a-z\d+.-]*:)(?:\/\/([^/?#]*))?([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/i.exec(resolved);
    if (!match) throw new TypeError('Invalid URL');
    const scheme = match[1].toLowerCase();
    const origin = scheme === 'http:' || scheme === 'https:' ? androidHttpOrigin(resolved) : null;
    if ((scheme === 'http:' || scheme === 'https:') && !origin) throw new TypeError('Invalid HTTP(S) URL');
    this.scheme = scheme;
    this.authority = origin ? origin.slice(scheme.length + 2) : match[2] ?? '';
    this.path = match[3] || (this.authority ? '/' : '');
    this.query = match[4] ?? '';
    this.fragment = match[5] ?? '';
    this.searchParams.reset(this.query);
  }
  get href(): string { return this.scheme + (this.authority ? '//' + this.authority : '') + this.path + this.search + this.hash; }
  set href(value: string) { this.parse(String(value)); }
  get origin(): string { return androidHttpOrigin(this.href) ?? 'null'; }
  get protocol(): string { return this.scheme; }
  set protocol(value: string) { this.href = String(value).replace(/:?$/, ':') + this.href.slice(this.scheme.length); }
  get host(): string { return this.authority; }
  set host(value: string) { this.href = this.scheme + '//' + String(value) + this.path + this.search + this.hash; }
  get hostname(): string {
    return this.authority.startsWith('[') ? this.authority.slice(0, this.authority.indexOf(']') + 1) :
      this.authority.replace(/:\d+$/, '');
  }
  set hostname(value: string) { this.host = String(value) + (this.port ? ':' + this.port : ''); }
  get port(): string { return this.authority.slice(this.hostname.length).replace(/^:/, ''); }
  set port(value: string) { this.host = this.hostname + (value ? ':' + String(value) : ''); }
  get pathname(): string { return this.path; }
  set pathname(value: string) { this.path = String(value).startsWith('/') ? String(value) : '/' + String(value); }
  get search(): string { return this.query ? '?' + this.query : ''; }
  set search(value: string) { this.query = String(value).replace(/^\?/, ''); this.searchParams.reset(this.query); }
  get hash(): string { return this.fragment ? '#' + this.fragment : ''; }
  set hash(value: string) { this.fragment = String(value).replace(/^#/, ''); }
  toString(): string { return this.href; }
  toJSON(): string { return this.href; }
}

type AbortListener = ((event: { type: string; target: AndroidHostAbortSignal }) => void) |
  { handleEvent(event: { type: string; target: AndroidHostAbortSignal }): void };
class AndroidHostAbortSignal {
  aborted = false;
  reason: unknown;
  onabort: AbortListener | null = null;
  private listeners = new Set<AbortListener>();
  addEventListener(type: string, listener: AbortListener | null): void { if (type === 'abort' && listener) this.listeners.add(listener); }
  removeEventListener(type: string, listener: AbortListener | null): void { if (type === 'abort' && listener) this.listeners.delete(listener); }
  throwIfAborted(): void { if (this.aborted) throw this.reason; }
  abort(reason: unknown): void {
    if (this.aborted) return;
    this.aborted = true; this.reason = reason ?? new Error('Operation aborted');
    const event = { type: 'abort', target: this };
    for (const listener of [...this.listeners, this.onabort]) {
      if (!listener) continue;
      try { typeof listener === 'function' ? listener(event) : listener.handleEvent(event); } catch { /* Notify remaining listeners. */ }
    }
    this.listeners.clear();
  }
}
class AndroidHostAbortController {
  readonly signal = new AndroidHostAbortSignal();
  abort(reason?: unknown): void { this.signal.abort(reason); }
}

export function installAndroidLuaHostPrimitives(host: any): void {
  host.TextEncoder ??= AndroidHostTextEncoder;
  host.TextDecoder ??= AndroidHostTextDecoder;
  host.URL ??= AndroidHostURL;
  host.URLSearchParams ??= AndroidHostSearchParams;
  host.AbortController ??= AndroidHostAbortController;
  host.AbortSignal ??= AndroidHostAbortSignal;
}

interface AndroidStorageBridge {
  load(origin: string, offset: number): { entries: Array<[string, string]>; nextOffset: number; done: boolean };
  set(origin: string, key: string, value: string): void;
  remove(origin: string, key: string): void;
}
export function createAndroidLuaStorageBackend(getUrl: () => string, bridge: AndroidStorageBridge): StorageBackend {
  let loadedOrigin: string | null = null;
  let values = new Map<string, string>();
  function current(): { origin: string; prefix: string } {
    const origin = androidHttpOrigin(getUrl());
    if (!origin) throw new Error('Native persistent storage requires an HTTP(S) origin');
    const prefix = storagePersistencePrefix('local', origin);
    if (loadedOrigin !== origin) {
      const loaded = new Map<string, string>();
      let offset = 0;
      for (let page = 0; page < 4096; page++) {
        const response = bridge.load(origin, offset);
        for (const [key, value] of response.entries) loaded.set(prefix + key, value);
        if (response.done) { values = loaded; loadedOrigin = origin; break; }
        if (!Number.isSafeInteger(response.nextOffset) || response.nextOffset <= offset) throw new Error('Invalid Android storage cursor');
        offset = response.nextOffset;
      }
      if (loadedOrigin !== origin) throw new Error('Native persistent storage enumeration limit exceeded');
    }
    return { origin, prefix };
  }
  function rawKey(key: string, prefix: string): string {
    if (!key.startsWith(prefix)) throw new Error('Native Lua storage origin mismatch');
    return key.slice(prefix.length);
  }
  return {
    get length() { current(); return values.size; },
    key(index) { current(); return [...values.keys()][index] ?? null; },
    getItem(key) { const { prefix } = current(); rawKey(key, prefix); return values.get(key) ?? null; },
    setItem(key, value) {
      const { origin, prefix } = current();
      bridge.set(origin, rawKey(key, prefix), value);
      values.set(key, value);
    },
    removeItem(key) {
      const { origin, prefix } = current();
      bridge.remove(origin, rawKey(key, prefix));
      values.delete(key);
    },
  };
}
