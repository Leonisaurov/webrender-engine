export type HistoryNavigation =
  | { kind: 'push' }
  | { kind: 'replace' }
  | { kind: 'traverse'; index: number }
  | { kind: 'none' };

export type HistoryStateValue = string | number | boolean | null;

type SessionHistoryEntry = { url: string; state: HistoryStateValue };

const MAX_SESSION_HISTORY_ENTRIES = 64;
const MAX_SESSION_HISTORY_URL_BYTES = 4 * 1024;
const MAX_SESSION_HISTORY_STATE_BYTES = 64 * 1024;
const MAX_SESSION_HISTORY_BYTES = 4 * 1024 * 1024;

function utf8Bytes(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

/** Bounded same-origin session history shared by the QuickJS and Lua bindings. */
export class EngineSessionHistory {
  readonly __auroraLuaHistory = true;
  private entries: SessionHistoryEntry[] = [{ url: 'about:blank', state: null }];
  private currentIndex = 0;

  constructor(private readonly engine: any) {}

  get length(): number {
    return this.entries.length;
  }

  get state(): HistoryStateValue {
    return this.entries[this.currentIndex]?.state ?? null;
  }

  stateAt(index: number): HistoryStateValue {
    return this.entries[index]?.state ?? null;
  }

  validateNavigationUrl(url: string): void {
    if (utf8Bytes(url) > MAX_SESSION_HISTORY_URL_BYTES) {
      throw new TypeError(`History URL exceeds the ${MAX_SESSION_HISTORY_URL_BYTES}-byte limit`);
    }
  }

  pushState(state: HistoryStateValue, _title = '', url?: string): void {
    const resolvedUrl = this.resolveSameOriginUrl(url);
    const next = this.entries.slice(0, this.currentIndex + 1);
    next.push({ url: resolvedUrl, state: this.validateState(state) });
    this.trimOldestEntries(next);
    this.ensureBudget(next);
    this.entries = next;
    this.currentIndex = next.length - 1;
    this.engine.setHistoryUrl(resolvedUrl);
  }

  replaceState(state: HistoryStateValue, _title = '', url?: string): void {
    const resolvedUrl = this.resolveSameOriginUrl(url);
    const next = [...this.entries];
    next[this.currentIndex] = { url: resolvedUrl, state: this.validateState(state) };
    this.ensureBudget(next);
    this.entries = next;
    this.engine.setHistoryUrl(resolvedUrl);
  }

  back(): void { this.go(-1); }
  forward(): void { this.go(1); }

  go(delta = 0): void {
    const amount = Number.isFinite(delta) ? Math.trunc(delta) : 0;
    if (amount === 0) {
      this.engine.reloadDocument();
      return;
    }
    const index = this.currentIndex + amount;
    const target = this.entries[index];
    if (!target) return;
    void this.engine.loadUrl(target.url, { kind: 'traverse', index });
  }

  /** Called only after a top-level document response is accepted. */
  commitNavigation(url: string, navigation: HistoryNavigation): void {
    if (navigation.kind === 'none') return;
    if (navigation.kind === 'traverse') {
      const entry = this.entries[navigation.index];
      if (!entry) return;
      entry.url = url;
      this.currentIndex = navigation.index;
      return;
    }
    if (navigation.kind === 'replace' || (this.currentIndex === 0 && this.entries[0]?.url === 'about:blank')) {
      this.entries[this.currentIndex] = { url, state: null };
      return;
    }
    const next = this.entries.slice(0, this.currentIndex + 1);
    next.push({ url, state: null });
    this.trimOldestEntries(next);
    this.ensureBudget(next);
    this.entries = next;
    this.currentIndex = next.length - 1;
  }

  private resolveSameOriginUrl(url?: string): string {
    const currentUrl = String(this.engine.currentUrl ?? 'about:blank');
    if (url === undefined || url === '') return currentUrl;
    let current: URL;
    let next: URL;
    try {
      current = new URL(currentUrl);
      next = new URL(url, current);
    } catch {
      throw new TypeError('History URL must be valid and same-origin');
    }
    if (current.origin === 'null' || next.origin !== current.origin) {
      throw new TypeError('History URL must be same-origin with the active document');
    }
    return next.href;
  }

  private validateState(state: HistoryStateValue): HistoryStateValue {
    if (state === null || typeof state === 'boolean') return state;
    if (typeof state === 'number') {
      if (!Number.isFinite(state)) throw new TypeError('History state numbers must be finite');
      return state;
    }
    if (typeof state !== 'string') {
      throw new TypeError('History state currently supports only null, strings, booleans and finite numbers');
    }
    if (utf8Bytes(state) > MAX_SESSION_HISTORY_STATE_BYTES) {
      throw new TypeError(`History state exceeds the ${MAX_SESSION_HISTORY_STATE_BYTES}-byte limit`);
    }
    return state;
  }

  private ensureBudget(entries: readonly SessionHistoryEntry[]): void {
    if (entries.length > MAX_SESSION_HISTORY_ENTRIES) {
      throw new RangeError(`Session history exceeds ${MAX_SESSION_HISTORY_ENTRIES} entries`);
    }
    let bytes = 0;
    for (const entry of entries) {
      const urlBytes = utf8Bytes(entry.url);
      if (urlBytes > MAX_SESSION_HISTORY_URL_BYTES) {
        throw new TypeError(`History URL exceeds the ${MAX_SESSION_HISTORY_URL_BYTES}-byte limit`);
      }
      bytes += urlBytes + historyStateBytes(entry.state);
      if (bytes > MAX_SESSION_HISTORY_BYTES) {
        throw new RangeError(`Session history exceeds the ${MAX_SESSION_HISTORY_BYTES}-byte limit`);
      }
    }
  }

  private trimOldestEntries(entries: SessionHistoryEntry[]): void {
    const totalBytes = () => entries.reduce((sum, entry) =>
      sum + utf8Bytes(entry.url) + historyStateBytes(entry.state), 0);
    while (entries.length > 1
      && (entries.length > MAX_SESSION_HISTORY_ENTRIES || totalBytes() > MAX_SESSION_HISTORY_BYTES)) {
      entries.shift();
    }
  }
}

function historyStateBytes(state: HistoryStateValue): number {
  if (state === null) return 0;
  if (typeof state === 'boolean') return 1;
  if (typeof state === 'number') return 8;
  return utf8Bytes(state);
}
