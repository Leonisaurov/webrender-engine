import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { validateInventory } from '../scripts/validate-js-fidelity-inventory.mjs';

const baseline = JSON.parse(await readFile(new URL('../docs/js-fidelity/inventory.json', import.meta.url), 'utf8'));
const copy = () => structuredClone(baseline);
const rejects = async (mutate, expected) => {
  const inventory = copy(); mutate(inventory);
  const errors = await validateInventory(inventory);
  assert.ok(errors.some(error => error.includes(expected)), `expected ${expected}; got ${errors.join(' | ')}`);
};

test('real inventory validates and derives reproducible totals', async () => {
  const { errors, counts } = await validateInventory(baseline, { returnCounts: true });
  assert.deepEqual(errors, []);
  assert.equal(counts.members, baseline.members.length);
  assert.equal(counts.families, 7);
});

test('rejects duplicate capability IDs', async () => rejects(x => { x.members[1].id = x.members[0].id; }, 'duplicate capability id'));
test('rejects missing source files', async () => rejects(x => { x.members[0].web.source[0].path = 'src/missing-inventory-source.ts'; }, 'missing source path'));
test('rejects nonexistent test references', async () => rejects(x => { x.members[0].web.tests = [{ path: 'tests/not-a-real-test.mjs', line: 1, coverage: 'direct-assertion', assertion: 'invented' }]; }, 'missing test path'));
test('rejects invalid status values', async () => rejects(x => { x.members[0].web.implementation = 'verified-ish'; }, 'invalid/missing implementation status'));
test('rejects missing required fields', async () => rejects(x => { delete x.members[0].normative; }, 'missing required field normative'));
test('rejects unsupported verification claims without test evidence', async () => rejects(x => { x.members[0].web.verification = 'dynamically-verified'; x.members[0].web.tests = []; }, 'dynamically-verified requires a real test/evidence reference'));
test('rejects inconsistent summary totals', async () => rejects(x => { x.summary.counts.members++; }, 'inconsistent totals: summary.counts.members'));
