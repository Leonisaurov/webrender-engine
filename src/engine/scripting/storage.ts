/** In-memory Storage area shared by language runtimes in one loaded document. */
export class StorageArea {
  static readonly maxEntries = 1024;
  static readonly maxBytes = 5 * 1024 * 1024;
  private readonly values = new Map<string, string>();
  private readonly encoder = new TextEncoder();
  private usedBytes = 0;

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
    const previousValue = this.values.get(normalizedKey);
    const isNewKey = previousValue === undefined;
    if (isNewKey && this.values.size >= StorageArea.maxEntries) {
      throw new Error('QuotaExceededError: document storage entry limit exceeded');
    }
    const previousBytes = isNewKey ? 0 : this.byteLength(normalizedKey) + this.byteLength(previousValue!);
    const nextBytes = this.byteLength(normalizedKey) + this.byteLength(normalizedValue);
    if (this.usedBytes - previousBytes + nextBytes > StorageArea.maxBytes) {
      throw new Error('QuotaExceededError: document storage byte limit exceeded');
    }
    this.values.set(normalizedKey, normalizedValue);
    this.usedBytes = this.usedBytes - previousBytes + nextBytes;
  }

  removeItem(key: string): void {
    const normalizedKey = String(key);
    const previousValue = this.values.get(normalizedKey);
    if (previousValue === undefined) return;
    this.usedBytes -= this.byteLength(normalizedKey) + this.byteLength(previousValue);
    this.values.delete(normalizedKey);
  }

  clear(): void {
    this.values.clear();
    this.usedBytes = 0;
  }

  private byteLength(value: string): number { return this.encoder.encode(value).byteLength; }
}
