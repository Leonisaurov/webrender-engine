import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { validateLabReport } from '../scripts/css-lab-evidence.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const corpusBytes = readFileSync(new URL('../css-fidelity/lab-cases.json', import.meta.url));
const manifest = JSON.parse(readFileSync(new URL('../css-fidelity/source-surface-manifest.json', import.meta.url)));
const artifactDir = new URL('../css-fidelity/artifacts/', import.meta.url);
mkdirSync(artifactDir, { recursive: true });
const artifactPath = new URL('../css-fidelity/artifacts/schema-self-test.png', import.meta.url);
const artifact = Buffer.from('css evidence artifact self-test');
writeFileSync(artifactPath, artifact);
const values = [false, 0, '', null, []];
const corpus = { viewport: { width: 1, height: 1, deviceScaleFactor: 1 }, cases: values.map((value, i) => ({ id: `value-${i}`, group: 'typed', html: `<i>${i}</i>`, expected: value, comparison: i === 4 ? 'record-only' : 'exact', dimensions: ['layout-geometry'], inventoryIds: ['canonical-longhand:width'], normativeReferences: ['ref'] })) };
const report = {
  schemaVersion: 1,
  execution: { status: 'COMPLETED', checkoutSha: 'a'.repeat(40), measurementCheckoutSha: 'a'.repeat(40) },
  provenance: { caseCorpusSha256: hash(corpusBytes), runnerSha256: hash(readFileSync(new URL('../scripts/css-differential-lab.mjs', import.meta.url))), lockfileSha256: hash(readFileSync(new URL('../bun.lock', import.meta.url))), sourceGroups: Object.fromEntries(manifest.groups.map(group => [group.id, group.fingerprint])) },
  environment: { chromium: { product: 'Chromium 158', executable: '/usr/bin/chromium' }, node: 'v22.0.0', viewport: corpus.viewport, font: { resolvedFamily: 'Test Sans', fileSha256: 'e'.repeat(64) } },
  cases: corpus.cases.map(test => ({ id: test.id, assertionId: `${test.id}.measurement`, group: test.group, dimensions: test.dimensions, inventoryIds: test.inventoryIds, fixtureSha256: hash(test.html), normativeReferences: ['ref'], executionStatus: 'MEASURED', assertionStatus: test.comparison === 'exact' ? 'PASS' : 'UNASSERTED', discrepancyCategory: test.comparison === 'exact' ? 'NONE' : 'NOT_ASSERTED', knownDiscrepancy: null, comparison: { method: test.comparison, tolerance: test.comparison === 'exact' ? 0 : null }, oracleAgreement: true, measurements: { expected: test.expected, aurora: test.expected, chromium: test.expected }, artifacts: { auroraVisual: 'artifacts/schema-self-test.png', chromiumVisual: 'artifacts/schema-self-test.png', auroraVisualSha256: hash(artifact), chromiumVisualSha256: hash(artifact) } })),
};
const normative = { references: [{ id: 'ref' }] };
assert.deepEqual(validateLabReport(report, corpus, manifest, normative), { cases: 5, assertions: 5, groups: 1 });
const clone = value => structuredClone(value);
const rejects = (value, pattern) => assert.throws(() => validateLabReport(value, corpus, manifest, normative), pattern);
const missing = clone(report); delete missing.cases[0].measurements.expected;
rejects(missing, /Missing typed measurement/);
const conflicting = clone(report); conflicting.cases[0].assertionStatus = 'FAIL';
rejects(conflicting, /outcome does not match/);
const missingCase = clone(report); missingCase.cases.pop();
rejects(missingCase, /Missing required measurements/);
const staleFixture = clone(report); staleFixture.cases[0].fixtureSha256 = 'd'.repeat(64);
rejects(staleFixture, /Fixture content fingerprint mismatch/);
const unresolved = clone(report); unresolved.cases[0].inventoryIds = ['canonical-longhand:not-a-real-property'];
rejects(unresolved, /unresolved inventory reference/);
const noDimension = clone(report); noDimension.cases[0].dimensions = [];
rejects(noDimension, /Missing applicable fidelity dimension/);
const noReference = clone(report); noReference.cases[0].normativeReferences = [];
rejects(noReference, /normative association/);
const noArtifact = clone(report); delete noArtifact.cases[0].artifacts.auroraVisual;
rejects(noArtifact, /Missing visual artifact metadata/);
const badEnvironment = clone(report); badEnvironment.environment.font.fileSha256 = 'not-a-hash';
rejects(badEnvironment, /Incomplete or mismatched environment/);
const duplicate = clone(report); duplicate.cases[1].assertionId = duplicate.cases[0].assertionId;
rejects(duplicate, /duplicate assertion identifier/);
const failedHarness = clone(report); failedHarness.execution.status = 'HARNESS_FAILURE';
rejects(failedHarness, /did not complete/);
const discrepancy = clone(report);
discrepancy.cases[0].measurements = {
  expected: { width: '100px', color: 'rgb(1, 2, 3)' },
  aurora: { width: 'invalid', color: 'rgb(1, 2, 3)' },
  chromium: { width: '100px', color: 'rgb(1, 2, 3)' },
};
discrepancy.cases[0].assertionStatus = 'FAIL';
discrepancy.cases[0].executionStatus = 'MEASURED_DISCREPANCY';
discrepancy.cases[0].discrepancyCategory = 'ENGINE_BEHAVIOR_DISCREPANCY';
discrepancy.cases[0].oracleAgreement = false;
const corpusWithFinding = clone(corpus);
corpusWithFinding.cases[0].expected = { width: '100px', color: 'rgb(1, 2, 3)' };
corpusWithFinding.cases[0].knownDiscrepancy = {
  id: 'CSS-0C-PARSE-001', category: 'confirmed-engine-semantic', severity: 'medium', targetPhase: 'CSS-1',
  productionSources: ['src/engine/css/styledecl.ts'], reason: 'Known test discrepancy.',
  allowedDifferences: [{ field: 'width', expected: '100px', aurora: 'invalid', chromium: '100px' }],
};
discrepancy.cases[0].knownDiscrepancy = corpusWithFinding.cases[0].knownDiscrepancy;
assert.equal(validateLabReport(discrepancy, corpusWithFinding, manifest, normative).cases, 5, 'a completed, individually reviewed field-level discrepancy remains valid measurement evidence');
const wrongKnownValue = clone(discrepancy); wrongKnownValue.cases[0].measurements.aurora.width = 'still wrong, but different';
assert.throws(() => validateLabReport(wrongKnownValue, corpusWithFinding, manifest, normative), /Known discrepancy outcome changed/);
const unrelatedKnownValue = clone(discrepancy); unrelatedKnownValue.cases[0].measurements.aurora.color = 'rgb(9, 9, 9)';
assert.throws(() => validateLabReport(unrelatedKnownValue, corpusWithFinding, manifest, normative), /unreviewed or missing measurement field/);
const repeatedFinding = clone(discrepancy), repeatedCorpus = clone(corpusWithFinding);
const secondFinding = clone(corpusWithFinding.cases[0].knownDiscrepancy);
secondFinding.allowedDifferences = [{ field: 'width', expected: '100px', aurora: 'calc(40px + 60px)', chromium: '100px' }];
repeatedCorpus.cases[1].expected = { width: '100px', color: 'rgb(1, 2, 3)' };
repeatedCorpus.cases[1].knownDiscrepancy = secondFinding;
repeatedFinding.cases[1].knownDiscrepancy = secondFinding;
repeatedFinding.cases[1].measurements = {
  expected: { width: '100px', color: 'rgb(1, 2, 3)' },
  aurora: { width: 'calc(40px + 60px)', color: 'rgb(1, 2, 3)' },
  chromium: { width: '100px', color: 'rgb(1, 2, 3)' },
};
repeatedFinding.cases[1].assertionStatus = 'FAIL';
repeatedFinding.cases[1].executionStatus = 'MEASURED_DISCREPANCY';
repeatedFinding.cases[1].discrepancyCategory = 'ENGINE_BEHAVIOR_DISCREPANCY';
repeatedFinding.cases[1].oracleAgreement = false;
assert.equal(validateLabReport(repeatedFinding, repeatedCorpus, manifest, normative).cases, 5, 'one reviewed finding may cover multiple exact case outcomes');
const conflictingFinding = clone(repeatedFinding);
conflictingFinding.cases[1].knownDiscrepancy.reason = 'Conflicting finding identity.';
repeatedCorpus.cases[1].knownDiscrepancy.reason = 'Conflicting finding identity.';
assert.throws(() => validateLabReport(conflictingFinding, repeatedCorpus, manifest, normative), /Conflicting metadata for known discrepancy/);
const unasserted = clone(report); unasserted.cases[4].measurements.expected = null;
assert.equal(validateLabReport(unasserted, corpus, manifest, normative).assertions, 5);
rmSync(artifactPath, { force: true });
console.log('PASS CSS differential evidence schema and failure-injection checks (18 cases)');
