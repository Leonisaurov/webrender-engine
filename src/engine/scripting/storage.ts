const HOST_STORAGE_NAMESPACE = '__aurora_polyglot_storage_v1__:';
const MAX_HOST_STORAGE_KEYS = 16_384;

/** Shared key namespace for platform-backed virtual-origin storage. */
export function storagePersistencePrefix(kind: 'local' | 'session', origin: string): string {
  return `${HOST_STORAGE_NAMESPACE}${kind}:${encodeURIComponent(origin)}:`;
}

/** The synchronous subset of the browser Storage interface used by Aurora. */
export interface StorageBackend {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface StorageBackends {
  local?: StorageBackend;
  session?: StorageBackend;
}

/** Use the browser's storage when available; opaque or restricted hosts fall back to memory. */
export function getBrowserStorageBackends(): StorageBackends {
  if (typeof window === 'undefined') return {};
  let local: StorageBackend | undefined;
  let session: StorageBackend | undefined;
  try {
    local = window.localStorage;
    void local.length;
  } catch { local = undefined; }
  try {
    session = window.sessionStorage;
    void session.length;
  } catch { session = undefined; }
  return { local, session };
}

/** One Storage area belonging to a single virtual origin and storage kind. */
export class StorageArea {
  static readonly maxEntries = 1024;
  static readonly maxBytes = 5 * 1024 * 1024;
  private readonly values = new Map<string, string>();
  private readonly entryBytes = new Map<string, number>();
  private readonly encoder = new TextEncoder();
  private usedBytes = 0;
  private backend: StorageBackend | undefined;

  constructor(
    private readonly onBytesChanged?: (delta: number, commit: boolean) => void,
    backend?: StorageBackend,
    private readonly persistencePrefix = '',
  ) {
    this.backend = backend;
    if (this.backend && this.persistencePrefix) this.restorePersistedEntries();
  }

  get length(): number { return this.values.size; }

  key(index: number): string | null {
    // Web IDL's unrestricted `unsigned long` conversion maps non-finite
    // numbers to zero, truncates finite numbers, then reduces modulo 2^32.
    return [...this.values.keys()][index >>> 0] ?? null;
  }

  getItem(key: string): string | null {
    return this.values.get(String(key)) ?? null;
  }

  setItem(key: string, value: string): void {
    const normalizedKey = String(key);
    const normalizedValue = String(value);
    const minimumNextBytes = normalizedKey.length + normalizedValue.length;
    if (minimumNextBytes > StorageArea.maxBytes) {
      throw new Error('QuotaExceededError: storage area byte limit exceeded');
    }
    const previousValue = this.values.get(normalizedKey);
    const isNewKey = previousValue === undefined;
    if (isNewKey && this.values.size >= StorageArea.maxEntries) {
      throw new Error('QuotaExceededError: storage area entry limit exceeded');
    }
    const previousBytes = isNewKey ? 0 : this.entryBytes.get(normalizedKey)!;
    const baseBytes = this.usedBytes - previousBytes;
    const minimumNextUsedBytes = baseBytes + minimumNextBytes;
    if (minimumNextUsedBytes > StorageArea.maxBytes) {
      throw new Error('QuotaExceededError: storage area byte limit exceeded');
    }
    this.onBytesChanged?.(minimumNextUsedBytes - this.usedBytes, false);
    const nextBytes = this.byteLength(normalizedKey) + this.byteLength(normalizedValue);
    const nextUsedBytes = baseBytes + nextBytes;
    if (nextUsedBytes > StorageArea.maxBytes) {
      throw new Error('QuotaExceededError: storage area byte limit exceeded');
    }
    const delta = nextUsedBytes - this.usedBytes;
    this.onBytesChanged?.(delta, false);
    this.persistSet(normalizedKey, normalizedValue);
    this.onBytesChanged?.(delta, true);
    this.values.set(normalizedKey, normalizedValue);
    this.entryBytes.set(normalizedKey, nextBytes);
    this.usedBytes = nextUsedBytes;
  }

  removeItem(key: string): void {
    const normalizedKey = String(key);
    const previousValue = this.values.get(normalizedKey);
    if (previousValue === undefined) return;
    const removedBytes = this.entryBytes.get(normalizedKey)!;
    this.persistRemove(normalizedKey);
    this.onBytesChanged?.(-removedBytes, true);
    this.usedBytes -= removedBytes;
    this.values.delete(normalizedKey);
    this.entryBytes.delete(normalizedKey);
  }

  clear(): void {
    this.persistClear();
    if (this.usedBytes) this.onBytesChanged?.(-this.usedBytes, true);
    this.values.clear();
    this.entryBytes.clear();
    this.usedBytes = 0;
  }

  private restorePersistedEntries(): void {
    const backend = this.backend;
    if (!backend) return;
    const persisted: Array<[string, string]> = [];
    try {
      const backendLength = backend.length;
      if (!Number.isSafeInteger(backendLength) || backendLength < 0 || backendLength > MAX_HOST_STORAGE_KEYS) {
        this.backend = undefined;
        return;
      }
      for (let index = 0; index < backendLength; index++) {
        const backendKey = backend.key(index);
        if (!backendKey?.startsWith(this.persistencePrefix)) continue;
        const value = backend.getItem(backendKey);
        if (value !== null) persisted.push([backendKey.slice(this.persistencePrefix.length), value]);
      }
    } catch {
      // A host may expose a Storage object but deny enumeration in this context.
      // Keep Aurora usable with an in-memory area when persistence cannot be read.
      this.backend = undefined;
      return;
    }

    if (persisted.length > StorageArea.maxEntries) {
      throw new Error('QuotaExceededError: persisted storage entry limit exceeded');
    }
    const restored: Array<[string, string, number]> = [];
    let restoredBytes = 0;
    for (const [key, value] of persisted) {
      const minimumBytes = key.length + value.length;
      if (minimumBytes > StorageArea.maxBytes) {
        throw new Error('QuotaExceededError: persisted storage byte limit exceeded');
      }
      const bytes = this.byteLength(key) + this.byteLength(value);
      restoredBytes += bytes;
      if (restoredBytes > StorageArea.maxBytes) {
        throw new Error('QuotaExceededError: persisted storage byte limit exceeded');
      }
      restored.push([key, value, bytes]);
    }
    this.onBytesChanged?.(restoredBytes, true);
    for (const [key, value, bytes] of restored) {
      this.values.set(key, value);
      this.entryBytes.set(key, bytes);
    }
    this.usedBytes = restoredBytes;
  }

  private persistSet(key: string, value: string): void {
    if (!this.backend || !this.persistencePrefix) return;
    this.backend.setItem(this.persistencePrefix + key, value);
  }

  private persistRemove(key: string): void {
    if (!this.backend || !this.persistencePrefix) return;
    this.backend.removeItem(this.persistencePrefix + key);
  }

  private persistClear(): void {
    const backend = this.backend;
    if (!backend || !this.persistencePrefix) return;
    const entries: Array<[string, string]> = [];
    const backendLength = backend.length;
    if (!Number.isSafeInteger(backendLength) || backendLength < 0 || backendLength > MAX_HOST_STORAGE_KEYS) {
      throw new Error('Host storage enumeration limit exceeded');
    }
    for (let index = 0; index < backendLength; index++) {
      const backendKey = backend.key(index);
      if (!backendKey?.startsWith(this.persistencePrefix)) continue;
      const value = backend.getItem(backendKey);
      if (value !== null) entries.push([backendKey, value]);
    }

    const removed: Array<[string, string]> = [];
    try {
      for (const [backendKey, value] of entries) {
        backend.removeItem(backendKey);
        removed.push([backendKey, value]);
      }
    } catch (error) {
      // Best effort rollback keeps the backing store consistent if a host throws mid-clear.
      for (const [backendKey, value] of removed) {
        try { backend.setItem(backendKey, value); } catch { /* Preserve the original host error. */ }
      }
      throw error;
    }
  }

  private byteLength(value: string): number { return this.encoder.encode(value).byteLength; }
}

/**
 * local/session Storage maps for one Engine browsing context, optionally
 * backed by the host's localStorage/sessionStorage.
 * Non-opaque origins use URL.origin, so scheme, host, and port define each
 * bucket while path and query changes keep the same bucket. Opaque URLs get a
 * fresh bucket for every loaded document because Aurora has no creator-origin
 * context to inherit for URLs such as about:blank or data:.
 */
export class EngineStorage {
  /** Aggregate UTF-8 budget across local/session areas and every origin in one Engine. */
  static readonly maxBytes = 10 * 1024 * 1024;
  /** Bounds retained origin buckets; empty buckets are discarded before rejecting a new origin. */
  static readonly maxOrigins = 128;
  private readonly originAreas = new Map<string, { local?: StorageArea; session?: StorageArea }>();
  private opaqueOriginSequence = 0;
  private originKey = '';
  private usedBytes = 0;
  private readonly backends: StorageBackends;

  constructor(initialUrl = 'about:blank', backends: StorageBackends = {}) {
    this.backends = backends;
    this.beginDocument(initialUrl);
  }

  beginDocument(url: string, baseUrl = 'about:blank'): void {
    let parsedUrl: URL;
    try {
      // Absolute document URLs are valid even if the prior document URL was a
      // relative path. Only relative inputs need the base URL to resolve.
      parsedUrl = new URL(url);
    } catch {
      try {
        parsedUrl = new URL(url, baseUrl);
      } catch {
        this.originKey = `opaque:${++this.opaqueOriginSequence}`;
        return;
      }
    }

    this.originKey = parsedUrl.origin === 'null'
      ? `opaque:${++this.opaqueOriginSequence}`
      : parsedUrl.origin;
  }

  get localStorageArea(): StorageArea {
    return this.getArea('local');
  }

  get sessionStorageArea(): StorageArea {
    return this.getArea('session');
  }

  private getArea(kind: 'local' | 'session'): StorageArea {
    let originAreas = this.originAreas.get(this.originKey);
    if (!originAreas) {
      if (this.originAreas.size >= EngineStorage.maxOrigins) this.evictEmptyOrigin();
      originAreas = {};
      this.originAreas.set(this.originKey, originAreas);
    }

    let area = originAreas[kind];
    if (!area) {
      const prefix = this.persistencePrefix(kind);
      area = new StorageArea((delta, commit) => {
        const nextUsedBytes = this.usedBytes + delta;
        if (nextUsedBytes > EngineStorage.maxBytes) {
          throw new Error('QuotaExceededError: engine storage byte limit exceeded');
        }
        if (commit) this.usedBytes = nextUsedBytes;
      }, prefix ? this.backends[kind] : undefined, prefix);
      originAreas[kind] = area;
    }
    return area;
  }

  private persistencePrefix(kind: 'local' | 'session'): string {
    if (!this.backends[kind] || this.originKey.startsWith('opaque:')) return '';
    return storagePersistencePrefix(kind, this.originKey);
  }

  private evictEmptyOrigin(): void {
    for (const [origin, areas] of this.originAreas) {
      if ((!areas.local || areas.local.length === 0)
        && (!areas.session || areas.session.length === 0)) {
        this.originAreas.delete(origin);
        return;
      }
    }
    throw new Error(
      `QuotaExceededError: engine storage origin bucket limit exceeded (${EngineStorage.maxOrigins} origins contain data; no empty bucket is available)`,
    );
  }
}
