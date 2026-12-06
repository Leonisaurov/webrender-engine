/** One in-memory Storage area belonging to a single origin and storage kind. */
export class StorageArea {
  static readonly maxEntries = 1024;
  static readonly maxBytes = 5 * 1024 * 1024;
  private readonly values = new Map<string, string>();
  private readonly entryBytes = new Map<string, number>();
  private readonly encoder = new TextEncoder();
  private usedBytes = 0;

  constructor(private readonly onBytesChanged?: (delta: number, commit: boolean) => void) {}

  get length(): number { return this.values.size; }

  key(index: number): string | null {
    if (!Number.isFinite(index) || index < 0) return null;
    return [...this.values.keys()][Math.trunc(index)] ?? null;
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
    this.onBytesChanged?.(nextUsedBytes - this.usedBytes, true);
    this.values.set(normalizedKey, normalizedValue);
    this.entryBytes.set(normalizedKey, nextBytes);
    this.usedBytes = nextUsedBytes;
  }

  removeItem(key: string): void {
    const normalizedKey = String(key);
    const previousValue = this.values.get(normalizedKey);
    if (previousValue === undefined) return;
    const removedBytes = this.entryBytes.get(normalizedKey)!;
    this.onBytesChanged?.(-removedBytes, true);
    this.usedBytes -= removedBytes;
    this.values.delete(normalizedKey);
    this.entryBytes.delete(normalizedKey);
  }

  clear(): void {
    if (this.usedBytes) this.onBytesChanged?.(-this.usedBytes, true);
    this.values.clear();
    this.entryBytes.clear();
    this.usedBytes = 0;
  }

  private byteLength(value: string): number { return this.encoder.encode(value).byteLength; }
}

/**
 * In-memory local/session Storage maps for one Engine browsing context.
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

  constructor(initialUrl = 'about:blank') {
    this.beginDocument(initialUrl);
  }

  beginDocument(url: string, baseUrl = 'about:blank'): void {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url, baseUrl);
    } catch {
      this.originKey = `opaque:${++this.opaqueOriginSequence}`;
      return;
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
      area = new StorageArea((delta, commit) => {
        const nextUsedBytes = this.usedBytes + delta;
        if (nextUsedBytes > EngineStorage.maxBytes) {
          throw new Error('QuotaExceededError: engine storage byte limit exceeded');
        }
        if (commit) this.usedBytes = nextUsedBytes;
      });
      originAreas[kind] = area;
    }
    return area;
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
