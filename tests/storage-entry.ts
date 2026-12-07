import assert from 'node:assert/strict';
import {
  EngineStorage, StorageArea,
  type StorageBackend, type StorageBackends,
} from '../src/engine/scripting/storage';

class TestStorageBackend implements StorageBackend {
  private readonly values = new Map<string, string>();
  failWrites = false;
  removeFailureAfter: number | null = null;
  private removeAttempts = 0;

  get length(): number { return this.values.size; }

  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }

  getItem(key: string): string | null { return this.values.get(key) ?? null; }

  setItem(key: string, value: string): void {
    if (this.failWrites) throw new Error('host storage write failed');
    this.values.set(String(key), String(value));
  }

  removeItem(key: string): void {
    if (this.removeFailureAfter !== null && this.removeAttempts++ === this.removeFailureAfter) {
      this.removeFailureAfter = null;
      throw new Error('host storage remove failed');
    }
    this.values.delete(String(key));
  }
}

const createBackends = (): { backends: StorageBackends; local: TestStorageBackend; session: TestStorageBackend } => {
  const local = new TestStorageBackend();
  const session = new TestStorageBackend();
  return { backends: { local, session }, local, session };
};

const keyConversionArea = new StorageArea();
keyConversionArea.setItem('first', '1');
keyConversionArea.setItem('second', '2');
assert.equal(keyConversionArea.key(Number.NaN), 'first', 'unsigned long conversion maps NaN to zero');
assert.equal(keyConversionArea.key(Number.POSITIVE_INFINITY), 'first', 'unsigned long conversion maps infinity to zero');
assert.equal(keyConversionArea.key(Number.NEGATIVE_INFINITY), 'first', 'unsigned long conversion maps negative infinity to zero');
assert.equal(keyConversionArea.key(2 ** 32), 'first', 'unsigned long conversion wraps modulo 2^32');
assert.equal(keyConversionArea.key(2 ** 32 + 1), 'second', 'unsigned long conversion wraps before key lookup');
assert.equal(keyConversionArea.key(1.9), 'second', 'unsigned long conversion truncates fractional indices');
assert.equal(keyConversionArea.key(-1), null, 'converted out-of-range indices return null');

const originStorage = new EngineStorage('https://aurora.test/first');
const firstLocalArea = originStorage.localStorageArea;
firstLocalArea.setItem('a', 'x'.repeat(StorageArea.maxBytes - 1));
originStorage.beginDocument('https://other.aurora.test/second', 'https://aurora.test/first');
originStorage.localStorageArea.setItem('b', 'x'.repeat(StorageArea.maxBytes - 1));
assert.equal(originStorage.localStorageArea.length, 1);
const originalEncode = TextEncoder.prototype.encode;
let encodeCalls = 0;
TextEncoder.prototype.encode = function (input?: string): Uint8Array {
  encodeCalls++;
  return originalEncode.call(this, input);
};
try {
  const beforeAggregateRejection = encodeCalls;
  assert.throws(
    () => originStorage.sessionStorageArea.setItem('c', 'x'),
    /QuotaExceededError: engine storage byte limit exceeded/,
  );
  assert.equal(encodeCalls, beforeAggregateRejection, 'aggregate overflow must be rejected before UTF-8 encoding');
  assert.equal(originStorage.sessionStorageArea.length, 0, 'failed aggregate writes must not mutate the area');
  originStorage.localStorageArea.removeItem('b');
  originStorage.sessionStorageArea.setItem('c', 'x');
  assert.equal(originStorage.sessionStorageArea.getItem('c'), 'x', 'removing data must free aggregate budget');

  const area = new StorageArea();
  const before = encodeCalls;
  assert.throws(
    () => area.setItem('large', 'x'.repeat(StorageArea.maxBytes + 1)),
    /QuotaExceededError: storage area byte limit exceeded/,
  );
  assert.equal(encodeCalls, before, 'obviously oversized strings must be rejected before UTF-8 encoding');
} finally {
  TextEncoder.prototype.encode = originalEncode;
}

const persisted = createBackends();
persisted.local.setItem('host-owned', 'keep');
const firstContext = new EngineStorage('https://aurora.test/first', persisted.backends);
firstContext.localStorageArea.setItem('theme', 'dark');
firstContext.sessionStorageArea.setItem('tab-state', 'active');

const differentVirtualOrigin = new EngineStorage('https://other.aurora.test/page', persisted.backends);
assert.equal(differentVirtualOrigin.localStorageArea.length, 0, 'persisted values are isolated by virtual origin');
assert.equal(differentVirtualOrigin.sessionStorageArea.length, 0, 'session values are isolated by virtual origin');

const reopenedContext = new EngineStorage('https://aurora.test/reloaded', persisted.backends);
assert.equal(reopenedContext.localStorageArea.getItem('theme'), 'dark', 'localStorage survives EngineStorage recreation');
assert.equal(reopenedContext.sessionStorageArea.getItem('tab-state'), 'active', 'sessionStorage survives recreation in the same host session');

const staleView = new EngineStorage('https://shared-clear.test/', persisted.backends);
const staleLocalArea = staleView.localStorageArea;
const concurrentWriter = new EngineStorage('https://shared-clear.test/', persisted.backends);
concurrentWriter.localStorageArea.setItem('written-later', 'shared');
staleLocalArea.clear();
assert.equal(
  new EngineStorage('https://shared-clear.test/', persisted.backends).localStorageArea.length,
  0,
  'clear removes persisted same-origin keys written after this area was opened',
);

reopenedContext.localStorageArea.removeItem('theme');
reopenedContext.sessionStorageArea.clear();
assert.equal(new EngineStorage('https://aurora.test/again', persisted.backends).localStorageArea.getItem('theme'), null);
assert.equal(new EngineStorage('https://aurora.test/again', persisted.backends).sessionStorageArea.getItem('tab-state'), null);
assert.equal(persisted.local.getItem('host-owned'), 'keep', 'clearing an Aurora area preserves unrelated host storage');

const opaqueContext = new EngineStorage('data:text/html,one', persisted.backends);
opaqueContext.localStorageArea.setItem('secret', 'per-document');
opaqueContext.beginDocument('data:text/html,two');
assert.equal(opaqueContext.localStorageArea.getItem('secret'), null, 'opaque origins do not persist across documents');

const writeFailure = createBackends();
const writeFailureContext = new EngineStorage('https://write-failure.test/', writeFailure.backends);
writeFailure.local.failWrites = true;
assert.throws(() => writeFailureContext.localStorageArea.setItem('partial', 'value'), /host storage write failed/);
assert.equal(writeFailureContext.localStorageArea.length, 0, 'failed persistence does not mutate memory');
writeFailure.local.failWrites = false;
writeFailureContext.localStorageArea.setItem('saved', 'value');
assert.equal(new EngineStorage('https://write-failure.test/', writeFailure.backends).localStorageArea.getItem('saved'), 'value');

const clearFailure = createBackends();
const clearFailureContext = new EngineStorage('https://clear-failure.test/', clearFailure.backends);
clearFailureContext.localStorageArea.setItem('one', '1');
clearFailureContext.localStorageArea.setItem('two', '2');
clearFailure.local.removeFailureAfter = 1;
assert.throws(() => clearFailureContext.localStorageArea.clear(), /host storage remove failed/);
assert.equal(clearFailureContext.localStorageArea.length, 2, 'failed clear leaves the in-memory area intact');
const afterFailedClear = new EngineStorage('https://clear-failure.test/', clearFailure.backends).localStorageArea;
assert.equal(afterFailedClear.getItem('one'), '1', 'failed clear rolls back completed host removals');
assert.equal(afterFailedClear.getItem('two'), '2');
clearFailureContext.localStorageArea.clear();
assert.equal(new EngineStorage('https://clear-failure.test/', clearFailure.backends).localStorageArea.length, 0);

const deniedBackend: StorageBackend = {
  get length(): number { throw new Error('storage denied'); },
  key() { return null; },
  getItem() { return null; },
  setItem() { throw new Error('storage denied'); },
  removeItem() { throw new Error('storage denied'); },
};
const deniedContext = new EngineStorage('https://memory-fallback.test/', { local: deniedBackend });
deniedContext.localStorageArea.setItem('memory-only', 'ok');
assert.equal(deniedContext.localStorageArea.getItem('memory-only'), 'ok', 'blocked host storage falls back to memory');
assert.equal(new EngineStorage('https://memory-fallback.test/', { local: deniedBackend }).localStorageArea.length, 0);

const oversizedHostStorage = new TestStorageBackend();
for (let index = 0; index < 16_385; index++) oversizedHostStorage.setItem(`host-${index}`, 'value');
const oversizedHostContext = new EngineStorage('https://oversized-host.test/', { local: oversizedHostStorage });
oversizedHostContext.localStorageArea.setItem('fallback', 'memory-only');
assert.equal(oversizedHostContext.localStorageArea.getItem('fallback'), 'memory-only');
assert.equal(oversizedHostStorage.length, 16_385, 'enumeration cap falls back without writing to host storage');

const emptyBuckets = new EngineStorage('https://bucket-0.test/first');
for (let index = 0; index < EngineStorage.maxOrigins; index++) {
  emptyBuckets.beginDocument(`https://bucket-${index}.test/page`, 'https://seed.test/');
  emptyBuckets.localStorageArea;
  emptyBuckets.sessionStorageArea;
}
emptyBuckets.beginDocument('https://bucket-0.test/return', 'https://seed.test/');
emptyBuckets.localStorageArea.setItem('keep', 'value');
emptyBuckets.beginDocument(`https://bucket-${EngineStorage.maxOrigins}.test/new`, 'https://seed.test/');
assert.doesNotThrow(() => emptyBuckets.localStorageArea, 'a new origin should evict an empty bucket first');
emptyBuckets.beginDocument('https://bucket-0.test/return', 'https://seed.test/');
assert.equal(emptyBuckets.localStorageArea.getItem('keep'), 'value', 'empty eviction must preserve data in occupied origins');

const fullBuckets = new EngineStorage('https://full-0.test/first');
for (let index = 0; index < EngineStorage.maxOrigins; index++) {
  fullBuckets.beginDocument(`https://full-${index}.test/page`, 'https://seed.test/');
  fullBuckets.localStorageArea.setItem('keep', String(index));
}
fullBuckets.beginDocument(`https://full-${EngineStorage.maxOrigins}.test/new`, 'https://seed.test/');
assert.throws(
  () => fullBuckets.localStorageArea,
  /QuotaExceededError: engine storage origin bucket limit exceeded.*no empty bucket is available/,
  'when every origin has data, reject without discarding an existing bucket',
);
for (let index = 0; index < EngineStorage.maxOrigins; index++) {
  fullBuckets.beginDocument(`https://full-${index}.test/return`, 'https://seed.test/');
  assert.equal(fullBuckets.localStorageArea.getItem('keep'), String(index), `origin ${index} data must survive rejection`);
}

console.log('Storage: quotas, virtual-origin persistence, host isolation, transactional failures, and memory fallback passed');
