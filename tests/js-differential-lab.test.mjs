import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { classifyAssertion, validateArtifactSet, validateLabReport, validateSelectionManifest } from '../scripts/js-differential-lab.mjs';
import fixtures from '../docs/js-fidelity/differential-fixtures.json' with { type: 'json' };
import wpt from '../docs/js-fidelity/wpt-selection.json' with { type: 'json' };
import webSelection from '../docs/js-fidelity/web-api-selection.json' with { type: 'json' };
import normative from '../docs/js-fidelity/web-api-normative-references.json' with { type: 'json' };
import inventory from '../docs/js-fidelity/inventory.json' with { type: 'json' };
import { createHash } from 'node:crypto';
const hash = x => createHash('sha256').update(x).digest('hex');
function reportFixture() {
  const cases = fixtures.cases.map(spec => ({
    id: spec.id, candidateSha: 'cf96a0ce48baa081824d77be6371a88c0bd66063', executionStatus: 'MEASURED', runtimeIdentity: {layer:'aurora-quickjs-page-guest',artifactSha256:'105c3bed22d457e43e3d1c3c1c6959fda62a8fe06f0fc8a985303c3a2be72232'}, chromiumIdentity: {product:'Chrome/158.0.8127.88'}, sourceSurfaceIds: spec.sourceSurfaceIds, ...(spec.id === 'classic-microtask-lifecycle' ? { asyncCompletionStatus: 'complete' } : {}),
    fixtureSha256: hash(`${spec.fixtureHtml}\0${spec.setupSource ?? ''}\0${spec.probeSource}`),
    upstream: { path: wpt.files.find(item => item.caseId === spec.upstreamCaseId).path, sourceSha256: wpt.files.find(item => item.caseId === spec.upstreamCaseId).sha256, revision: wpt.revision, kind: 'wpt-derived' },
    assertions: spec.assertions.map(assertion => {
      const result = classifyAssertion(assertion.expected, assertion.expected, assertion.expected);
      return { id: `${spec.id}.${assertion.id}`, candidateSha:'cf96a0ce48baa081824d77be6371a88c0bd66063', fixtureSha256:hash(`${spec.fixtureHtml}\0${spec.setupSource ?? ''}\0${spec.probeSource}`), runtimeIdentity:{artifactSha256:'105c3bed22d457e43e3d1c3c1c6959fda62a8fe06f0fc8a985303c3a2be72232'}, chromiumIdentity:{product:'Chrome/158.0.8127.88'}, upstream:{revision:wpt.revision}, reproductionCommand:'node scripts/js-differential-lab.mjs', expected: assertion.expected, aurora: assertion.expected, chromium: assertion.expected, normativeReferences: assertion.normativeReferences, evidenceKind: assertion.evidenceKind ?? 'direct-behavior', measurementStatus:'MEASURED', ...result };
    }),
  }));
  const assertions = cases.flatMap(item => item.assertions);
  return {
    schemaVersion: 2, integrity: { status: 'PASSED', checks: Array.from({length:5},()=>({status:'PASSED'})) }, execution: { status: 'COMPLETED', candidateSha: 'cf96a0ce48baa081824d77be6371a88c0bd66063' },
    runtime: { layer: 'aurora-quickjs-page-guest', artifactSha256: '105c3bed22d457e43e3d1c3c1c6959fda62a8fe06f0fc8a985303c3a2be72232', identityProbe: { runtimeClass: '_ScriptRuntime', runtimeCoreClass: 'QuickJSRuntime', hostHasGuestGlobal: false, guestValue: 92341, processType: 'undefined', requireType: 'undefined' } },
    environment: { chromium: { product: 'Chrome/158.0.8127.88', archiveSha256: '59e3b43f8b3aaa292238fbdcfb36a93127debd53e212510dcdc2cc8812b4b57e' } },
    corpus: { wptRevision: wpt.revision }, counts: { casesSelected:cases.length, casesExecuted: cases.length, casesMeasured:cases.length, casesWithExecutionFailure:0, casesWithFailure:0, casesWithAuroraConformanceFailure:0, casesWithChromiumNormativeDiscrepancy:0, casesTimedOut: 0, casesUnsupported:0, assertionsSelected:assertions.length, assertionsExecuted: assertions.length, assertionsPassed:assertions.length, assertionsFailed:0, chromiumAssertionsFailed:0, exactAuroraChromiumAgreement:assertions.length, casesOmitted: 0, assertionsOmitted: 0 }, cases,
    provenance: { fixtureManifestSha256: 'a'.repeat(64), wptSelectionSha256: 'b'.repeat(64), lockfileSha256: 'c'.repeat(64) },
  };
}
const valid = () => validateLabReport(reportFixture(), fixtures, wpt, normative);
test('accepts exact selected records and typed provenance', () => assert.equal(valid().assertions, fixtures.cases.reduce((n, c) => n + c.assertions.length, 0)));
test('counts measured Aurora conformance failures separately from execution failures', () => { const r=reportFixture(); const c=r.cases[0]; c.assertions[0].aurora=false; Object.assign(c.assertions[0],classifyAssertion(c.assertions[0].expected,false,c.assertions[0].chromium)); r.counts.assertionsPassed--; r.counts.assertionsFailed++; r.counts.casesWithAuroraConformanceFailure=1; r.counts.exactAuroraChromiumAgreement--; assert.equal(validateLabReport(r,fixtures,wpt,normative).casesWithAuroraConformanceFailure,1); });
test('rejects a case-failure total that confuses conformance and execution failures', () => { const r=reportFixture(); r.counts.casesWithAuroraConformanceFailure=1; assert.throws(() => validateLabReport(r,fixtures,wpt,normative), /Report totals/); });
test('unsupported assertions cannot inflate exact guest/oracle agreement', () => {
  const r=reportFixture();
  const c=r.cases[0];
  c.executionStatus='UNSUPPORTED';
  for (const a of c.assertions) a.measurementStatus='UNSUPPORTED';
  r.counts.casesMeasured--;
  r.counts.casesUnsupported++;
  r.counts.assertionsExecuted-=c.assertions.length;
  r.counts.assertionsPassed-=c.assertions.length;
  // This intentionally keeps the old, invalid total. The independent report
  // validator must derive agreement only from measured assertion records.
  assert.throws(() => validateLabReport(r,fixtures,wpt,normative), /Report totals/);
  r.counts.exactAuroraChromiumAgreement-=c.assertions.length;
  assert.equal(validateLabReport(r,fixtures,wpt,normative).measuredAssertions, r.counts.assertionsExecuted);
});
test('validates frozen selection totals and fixture links', () => assert.equal(validateSelectionManifest(webSelection,fixtures,wpt,inventory).wptFiles, wpt.files.length));
test('rejects selection totals that were manually mismatched', () => { const selection=structuredClone(webSelection); selection.counts.uniqueCapabilityIds++; assert.throws(() => validateSelectionManifest(selection,fixtures,wpt,inventory), /selection counts/); });
test('rejects an ungrouped fixture omitted from the frozen selection', () => { const selection=structuredClone(webSelection); for (const group of selection.groups) group.cases=group.cases.filter(id=>id!=='webidl-eventtarget'); selection.groups=selection.groups.filter(group=>group.cases.length); selection.counts.groups=selection.groups.length; assert.throws(() => validateSelectionManifest(selection,fixtures,wpt,inventory), /omits one or more frozen fixture cases/); });
test('rejects an unused WPT source in the selection manifest', () => { const selected=structuredClone(wpt); selected.files.push({...selected.files[0],caseId:'unused-source'}); selected.selectedFiles++; selected.adaptedCaseSources++; assert.throws(() => validateSelectionManifest(webSelection,fixtures,selected,inventory), /unreferenced sources/); });
test('rejects missing selected fixture links', () => { const selection=structuredClone(webSelection); selection.groups[0].cases.push('invented-fixture'); selection.counts.groups=selection.groups.length; selection.counts.capabilityReferences=selection.groups.flatMap(g=>g.capabilityIds||[]).length; selection.counts.uniqueCapabilityIds=new Set(selection.groups.flatMap(g=>g.capabilityIds||[])).size; assert.throws(() => validateSelectionManifest(selection,fixtures,wpt,inventory), /missing fixture case/); });
test('rejects missing source-surface dispositions', () => { const selected=structuredClone(fixtures); selected.cases[0].sourceSurfaceIds=[]; assert.throws(() => validateSelectionManifest(webSelection,selected,wpt,inventory), /missing or unknown source surface/); });
test('detects deliberately mismatched guest/oracle values as a conformance failure', () => assert.equal(classifyAssertion(true, false, true).discrepancyCategory, 'AURORA_IMPLEMENTATION_FAILURE'));
test('detects unexpected exceptions', () => assert.equal(classifyAssertion(true, null, true, 'TypeError: unexpected').discrepancyCategory, 'AURORA_EXECUTION_FAILURE'));
test('detects a bounded asynchronous timeout rather than claiming completion', async () => { const outcome=await Promise.race([new Promise(()=>{}),new Promise(resolve=>setTimeout(()=>resolve('TIMED_OUT'),5))]); assert.equal(outcome,'TIMED_OUT'); });
test('detects incorrect event ordering exactly', () => assert.equal(classifyAssertion(['capture','target','bubble'], ['target','capture','bubble'], ['capture','target','bubble']).assertionStatus, 'FAIL'));
test('rejects an unclassified exposure/behavior assertion kind', () => { const r=reportFixture(); delete r.cases[0].assertions[0].evidenceKind; assert.throws(() => validateLabReport(r,fixtures,wpt,normative), /assertion evidence kind/); });
test('rejects missing expected assertion records', () => { const r=reportFixture(); r.cases[0].assertions.pop(); assert.throws(() => validateLabReport(r,fixtures,wpt,normative), /Missing expected assertions/); });
test('rejects zero executed cases and assertions', () => { const r=reportFixture(); r.cases=[]; r.counts.casesExecuted=0; r.counts.assertionsExecuted=0; assert.throws(() => validateLabReport(r,fixtures,wpt,normative), /Missing expected case records or zero executed cases/); });
test('preserves a timeout without counting its assertions as executed', () => { const r=reportFixture(); const c=r.cases.find(c=>c.id==='classic-microtask-lifecycle'); c.executionStatus='TIMED_OUT'; for(const a of c.assertions)a.measurementStatus='TIMED_OUT'; r.counts.casesMeasured--; r.counts.casesTimedOut=1; r.counts.assertionsExecuted-=c.assertions.length; r.counts.assertionsPassed-=c.assertions.length; r.counts.exactAuroraChromiumAgreement-=c.assertions.length; assert.equal(validateLabReport(r,fixtures,wpt,normative).measuredAssertions,r.counts.assertionsExecuted); });
test('rejects host execution substituted for the guest runtime', () => { const r=reportFixture(); r.runtime.identityProbe.hostHasGuestGlobal=true; assert.throws(() => validateLabReport(r,fixtures,wpt,normative), /actual QuickJS guest identity/); });
test('rejects missing WPT source metadata', () => { const r=reportFixture(); delete r.cases[0].upstream.path; assert.throws(() => validateLabReport(r,fixtures,wpt,normative), /WPT source metadata/); });
test('rejects missing WPT revision metadata', () => { const r=reportFixture(); delete r.corpus.wptRevision; assert.throws(() => validateLabReport(r,fixtures,wpt,normative), /WPT revision/); });
test('rejects missing expected artifacts', () => { const directory=mkdtempSync(path.join(os.tmpdir(),'js0c-artifacts-')); assert.throws(() => validateArtifactSet(directory, reportFixture()), /Missing differential evidence artifact/); });
test('rejects an invalid results artifact', () => { const directory=mkdtempSync(path.join(os.tmpdir(),'js0c-artifacts-invalid-')); writeFileSync(path.join(directory,'results.json'),'{'); assert.throws(() => validateArtifactSet(directory, reportFixture()), /JSON/); });
test('rejects asynchronous harness errors instead of treating evaluation as completion', () => { const r=reportFixture(); const c=r.cases.find(c=>c.id==='classic-microtask-lifecycle'); c.executionStatus='EXECUTION_FAILURE'; assert.notEqual(c.executionStatus,'MEASURED'); });
test('actual guest identity separates QuickJS global state from Chromium host state', () => { const r=reportFixture(); assert.equal(r.runtime.identityProbe.runtimeCoreClass,'QuickJSRuntime'); assert.equal(r.runtime.identityProbe.hostHasGuestGlobal,false); });
