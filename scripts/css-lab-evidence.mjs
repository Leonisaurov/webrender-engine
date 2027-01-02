import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const hash = value => createHash('sha256').update(value).digest('hex');
const owns = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const isObject = value => value !== null && typeof value === 'object';

export function validateLabReport(report, corpus, manifest, normative, inventory = JSON.parse(readFileSync(resolve('css-fidelity/inventory.json'), 'utf8'))) {
  if (!isObject(report) || report.schemaVersion !== 1) throw new Error('Invalid differential report schema');
  if (report.execution?.status !== 'COMPLETED') throw new Error('Differential harness did not complete');
  if (!/^[a-f0-9]{40}$/.test(report.execution.checkoutSha ?? '') || report.execution.measurementCheckoutSha !== report.execution.checkoutSha) throw new Error('Invalid measurement checkout provenance');
  if (!/^[a-f0-9]{64}$/.test(report.provenance?.caseCorpusSha256 ?? '') || !/^[a-f0-9]{64}$/.test(report.provenance?.runnerSha256 ?? '') || !/^[a-f0-9]{64}$/.test(report.provenance?.lockfileSha256 ?? '')) throw new Error('Invalid runner or input fingerprint');
  if (report.provenance.runnerSha256 !== hash(readFileSync(resolve('scripts/css-differential-lab.mjs')))) throw new Error('Differential runner fingerprint mismatch');
  if (report.provenance.lockfileSha256 !== hash(readFileSync(resolve('bun.lock')))) throw new Error('Dependency lockfile fingerprint mismatch');
  if (report.provenance.caseCorpusSha256 !== hash(`${JSON.stringify(corpus, null, 2)}\n`) && report.provenance.caseCorpusSha256 !== hash(readFileSync(resolve('css-fidelity/lab-cases.json')))) throw new Error('Case corpus fingerprint mismatch');
  if (!report.environment?.chromium?.product || !report.environment?.chromium?.executable || report.environment.chromium.executable === 'unresolved' || !report.environment?.node || !report.environment?.font?.resolvedFamily || !/^[a-f0-9]{64}$/.test(report.environment.font.fileSha256 ?? '') || report.environment.viewport?.width !== corpus.viewport.width || report.environment.viewport?.height !== corpus.viewport.height || report.environment.viewport?.deviceScaleFactor !== corpus.viewport.deviceScaleFactor) throw new Error('Incomplete or mismatched environment manifest');
  const references = new Set(normative.references.map(item => item.id));
  const sourcePaths = new Set(manifest.groups.flatMap(group => group.files.map(file => file.path)));
  const knownFindings = new Map();
  const inventoryIds = new Set([...inventory.properties.map(item => `${item.category}:${item.name}`), ...inventory.nonPropertySurfaces.map(item => item.id)]);
  const dimensions = new Set(['parse-validation','css-supports','cascade-precedence','inheritance-defaults','computed-value','layout-geometry','painting','interaction-hit-testing','dynamic-behavior']);
  const caseIds = new Set();
  const assertions = new Set();
  if (!Array.isArray(report.cases) || report.cases.length !== corpus.cases.length || !report.cases.length) throw new Error('Missing required measurements or empty case selection');
  for (let i = 0; i < corpus.cases.length; i++) {
    const spec = corpus.cases[i], item = report.cases[i];
    if (item.id !== spec.id || item.group !== spec.group || caseIds.has(item.id)) throw new Error(`Missing, reordered, or duplicate case: ${item.id}`);
    caseIds.add(item.id);
    if (item.assertionId !== `${spec.id}.measurement` || assertions.has(item.assertionId)) throw new Error(`Missing or duplicate assertion identifier: ${item.assertionId}`);
    assertions.add(item.assertionId);
    if (!Array.isArray(item.inventoryIds) || !item.inventoryIds.length || item.inventoryIds.some(id => !inventoryIds.has(id)) || JSON.stringify(item.inventoryIds) !== JSON.stringify(spec.inventoryIds)) throw new Error(`Missing or unresolved inventory reference: ${item.id}`);
    if (!Array.isArray(item.dimensions) || !item.dimensions.length || item.dimensions.some(dimension => !dimensions.has(dimension)) || JSON.stringify(item.dimensions) !== JSON.stringify(spec.dimensions)) throw new Error(`Missing applicable fidelity dimension: ${item.id}`);
    if (JSON.stringify(item.knownDiscrepancy ?? null) !== JSON.stringify(spec.knownDiscrepancy ?? null)) throw new Error(`Known discrepancy metadata mismatch: ${item.id}`);
    if (item.knownDiscrepancy) {
      const finding = item.knownDiscrepancy;
      if (finding.category !== 'confirmed-engine-semantic' || !['low','medium','high'].includes(finding.severity) || !/^CSS-0C-[A-Z]+-\d{3}$/.test(finding.id ?? '') || finding.targetPhase !== 'CSS-1' || !finding.reason?.trim() || !Array.isArray(finding.productionSources) || !finding.productionSources.length || finding.productionSources.some(path => !sourcePaths.has(path)) || !Array.isArray(finding.allowedDifferences) || !finding.allowedDifferences.length) throw new Error(`Invalid or untraceable known discrepancy: ${item.id}`);
      const findingIdentity = JSON.stringify({ id: finding.id, category: finding.category, severity: finding.severity, targetPhase: finding.targetPhase, productionSources: finding.productionSources, reason: finding.reason });
      const previousIdentity = knownFindings.get(finding.id);
      if (previousIdentity && previousIdentity !== findingIdentity) throw new Error(`Conflicting metadata for known discrepancy: ${finding.id}`);
      const fields = new Set();
      for (const difference of finding.allowedDifferences) {
        if (!difference || typeof difference.field !== 'string' || fields.has(difference.field) || !owns(difference, 'expected') || !owns(difference, 'aurora') || !owns(difference, 'chromium')) throw new Error(`Known discrepancy needs unique typed field outcomes: ${item.id}`);
        fields.add(difference.field);
      }
      knownFindings.set(finding.id, findingIdentity);
    }
    if (item.fixtureSha256 !== hash(spec.html)) throw new Error(`Fixture content fingerprint mismatch: ${item.id}`);
    if (!Array.isArray(item.normativeReferences) || item.normativeReferences.length !== spec.normativeReferences.length || item.normativeReferences.some(id => !references.has(id) || !spec.normativeReferences.includes(id))) throw new Error(`Missing or unknown normative association: ${item.id}`);
    if (JSON.stringify(item.upstream ?? null) !== JSON.stringify(spec.upstream ?? null)) throw new Error(`Upstream attribution mismatch: ${item.id}`);
    if (spec.upstream && (!/^[a-f0-9]{40}$/.test(spec.upstream.revision ?? '') || !spec.upstream.path || !spec.upstream.changes)) throw new Error(`Incomplete pinned WPT adaptation metadata: ${item.id}`);
    if (!['MEASURED','MEASURED_DISCREPANCY'].includes(item.executionStatus)) throw new Error(`Incomplete measurement: ${item.id}`);
    if (!['PASS','FAIL','UNASSERTED'].includes(item.assertionStatus)) throw new Error(`Invalid assertion status: ${item.id}`);
    if (!['NONE','NOT_ASSERTED','ENGINE_BEHAVIOR_DISCREPANCY','CHROMIUM_DIVERGENCE_REVIEW','UNRESOLVED_EXPECTATION_OR_ORACLE'].includes(item.discrepancyCategory)) throw new Error(`Unclassified discrepancy: ${item.id}`);
    const m = item.measurements;
    if (!isObject(m) || !owns(m, 'expected') || !owns(m, 'aurora') || !owns(m, 'chromium')) throw new Error(`Missing typed measurement: ${item.id}`);
    for (const key of ['aurora','chromium']) if (m[key] === undefined) throw new Error(`Undefined observation: ${item.id}.${key}`);
    if (!isObject(item.comparison) || !['exact','record-only'].includes(item.comparison.method)) throw new Error(`Invalid comparison method: ${item.id}`);
    for (const side of ['aurora','chromium']) {
      const path = item.artifacts?.[`${side}Visual`];
      const digest = item.artifacts?.[`${side}VisualSha256`];
      if (typeof path !== 'string' || !path.startsWith('artifacts/') || !/^[a-f0-9]{64}$/.test(digest ?? '')) throw new Error(`Missing visual artifact metadata: ${item.id}.${side}`);
      if (hash(readFileSync(resolve('css-fidelity', path))) !== digest) throw new Error(`Visual artifact fingerprint mismatch: ${item.id}.${side}`);
    }
    if (spec.comparison === 'exact') {
      if (item.assertionStatus !== (JSON.stringify(m.expected) === JSON.stringify(m.aurora) ? 'PASS' : 'FAIL')) throw new Error(`Assertion outcome does not match typed values: ${item.id}`);
      if ((item.assertionStatus === 'FAIL') !== (item.executionStatus === 'MEASURED_DISCREPANCY')) throw new Error(`Measurement and assertion status conflict: ${item.id}`);
      const category = JSON.stringify(m.expected) === JSON.stringify(m.aurora) ? (JSON.stringify(m.expected) === JSON.stringify(m.chromium) ? 'NONE' : 'CHROMIUM_DIVERGENCE_REVIEW') : (JSON.stringify(m.expected) === JSON.stringify(m.chromium) ? 'ENGINE_BEHAVIOR_DISCREPANCY' : 'UNRESOLVED_EXPECTATION_OR_ORACLE');
      if (item.discrepancyCategory !== category) throw new Error(`Discrepancy classification mismatch: ${item.id}`);
      if ((category === 'ENGINE_BEHAVIOR_DISCREPANCY') !== Boolean(item.knownDiscrepancy)) throw new Error(`Engine discrepancy must have an individual reviewed finding: ${item.id}`);
      if (item.knownDiscrepancy) {
        const expectedObject = isObject(m.expected) && !Array.isArray(m.expected);
        const observedObject = isObject(m.aurora) && !Array.isArray(m.aurora);
        if (expectedObject !== observedObject) throw new Error(`Known discrepancy changes measurement shape: ${item.id}`);
        const keys = expectedObject ? [...new Set([...Object.keys(m.expected), ...Object.keys(m.aurora)])] : ['$'];
        const mismatch = keys.filter(key => expectedObject
          ? !owns(m.expected, key) || !owns(m.aurora, key) || JSON.stringify(m.expected[key]) !== JSON.stringify(m.aurora[key])
          : JSON.stringify(m.expected) !== JSON.stringify(m.aurora));
        const declared = item.knownDiscrepancy.allowedDifferences;
        if (JSON.stringify(mismatch.slice().sort()) !== JSON.stringify(declared.map(entry => entry.field).slice().sort())) throw new Error(`Known discrepancy includes an unreviewed or missing measurement field: ${item.id}`);
        for (const entry of declared) {
          const value = key => key === '$' ? m[key === 'expected' ? 'expected' : key === 'aurora' ? 'aurora' : 'chromium'] : m[key]?.[entry.field];
          for (const key of ['expected', 'aurora', 'chromium']) {
            if (JSON.stringify(value(key)) !== JSON.stringify(entry[key])) throw new Error(`Known discrepancy outcome changed for ${item.id}.${entry.field}`);
          }
        }
      }
      if (item.oracleAgreement !== (JSON.stringify(m.aurora) === JSON.stringify(m.chromium))) throw new Error(`Oracle agreement mismatch: ${item.id}`);
    } else if (item.assertionStatus !== 'UNASSERTED' || item.discrepancyCategory !== 'NOT_ASSERTED') throw new Error(`Record-only case falsely claims conformance: ${item.id}`);
  }
  const declaredGroups = new Set(corpus.cases.map(item => item.group));
  if (declaredGroups.size !== new Set(report.cases.map(item => item.group)).size) throw new Error('Missing execution group');
  if (Object.keys(report.provenance.sourceGroups ?? {}).length !== manifest.groups.length) throw new Error('Missing source group provenance');
  for (const group of manifest.groups) {
    const declaredFingerprint = hash(group.files.map(file => `${file.path}\0${file.sha256}`).join('\n'));
    if (declaredFingerprint !== group.fingerprint) throw new Error(`Invalid source-group manifest fingerprint: ${group.id}`);
    if (report.provenance.sourceGroups[group.id] !== group.fingerprint) throw new Error(`Source group provenance mismatch: ${group.id}`);
    for (const file of group.files) {
      const actual = hash(readFileSync(resolve(file.path)));
      if (actual !== file.sha256) throw new Error(`Stale source manifest: ${file.path}`);
    }
  }
  if (manifest.sourceDigest !== hash(manifest.groups.map(group => `${group.id}\0${group.fingerprint}`).join('\n')) || inventory.sourceDigest !== manifest.sourceDigest) throw new Error('Inventory/source manifest digest mismatch');
  return { cases: caseIds.size, assertions: assertions.size, groups: declaredGroups.size };
}
