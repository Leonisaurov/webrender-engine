import assert from 'node:assert/strict';
import { EngineStorage, StorageArea } from '../src/engine/scripting/storage';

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

console.log('Storage quotas: Engine byte/origin limits, empty-bucket eviction, and pre-encoding rejection passed');
