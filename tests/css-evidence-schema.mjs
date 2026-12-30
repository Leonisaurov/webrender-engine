import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { deriveMatrix, validateInputs } from '../scripts/css-evidence.mjs';

const inventory = JSON.parse(readFileSync(new URL('../css-fidelity/inventory.json', import.meta.url)));
const manifest = JSON.parse(readFileSync(new URL('../css-fidelity/source-surface-manifest.json', import.meta.url)));
const ledger = JSON.parse(readFileSync(new URL('../css-fidelity/evidence-cases.json', import.meta.url)));
const clone = value => structuredClone(value);
const rejects = (fn, pattern) => assert.throws(fn, pattern);

const matrix = deriveMatrix(inventory, manifest, ledger);
assert.equal(matrix.evidenceCaseCount, ledger.records.length);
assert.equal(matrix.assertionCount, ledger.records.reduce((count, record) => count + record.assertions.length, 0));
assert.equal(matrix.rows.length, (inventory.properties.length + inventory.nonPropertySurfaces.length) * matrix.dimensions.length);
assert.ok(matrix.rows.some(row => row.currentSubcases.length || row.staleSubcases.length || row.historicalSubcases.length));
assert.ok(matrix.rows.some(row => row.staleSubcases.some(item => item.assertionId === 'grid-gap-decoration.pixels')));
assert.ok(matrix.rows.some(row => [...row.currentSubcases, ...row.staleSubcases].some(item =>
  item.assertionId === 'current.run-52681659222.writing-mode.block-progression' && item.status === 'PARTIAL')),
  'prior writing-mode evidence remains visible when a shared source fingerprint changes');
assert.ok(matrix.rows.some(row => row.inventoryId === 'canonical-longhand:width' && row.dimension === 'computed-value' &&
  [...row.currentSubcases, ...row.staleSubcases, ...row.historicalSubcases].some(item =>
    item.assertionId.includes('run-52701404975.parse-computed-basic') && item.status === 'FAIL')),
  'historical CSS-0C-COMPUTED-001 failure remains visible after source fingerprint drift');

rejects(() => deriveMatrix({...inventory,properties:[],nonPropertySurfaces:[]},manifest,ledger), /Empty inventory/);
const duplicateInventory=clone(inventory); duplicateInventory.properties.push(clone(duplicateInventory.properties[0]));
rejects(() => deriveMatrix(duplicateInventory,manifest,ledger), /Duplicate inventory identifiers/);
const inconsistentTotals=clone(inventory); inconsistentTotals.counts.totalRecords++;
rejects(() => validateInputs(inconsistentTotals,manifest), /Inconsistent inventory category totals/);
const missingSource=clone(manifest); missingSource.groups=missingSource.groups.filter(group=>group.id!=='layout-consumers');
rejects(() => validateInputs(inventory,missingSource), /source group drift|Missing source declaration/);
rejects(() => deriveMatrix(inventory,manifest,{records:[]}), /Empty evidence case/);
const duplicate = clone(ledger); duplicate.records.push(clone(duplicate.records[0]));
rejects(() => deriveMatrix(inventory,manifest,duplicate), /Duplicate case/);
const unresolved = clone(ledger); unresolved.records[0].assertions[0].inventoryIds=['canonical-longhand:does-not-exist'];
rejects(() => deriveMatrix(inventory,manifest,unresolved), /Unresolved inventory reference/);
const invalidStatus = clone(ledger); invalidStatus.records[0].assertions[0].status='MAYBE';
rejects(() => deriveMatrix(inventory,manifest,invalidStatus), /Invalid evidence status/);
const invalidDimension = clone(ledger); invalidDimension.records[0].assertions[0].dimension='parse';
rejects(() => deriveMatrix(inventory,manifest,invalidDimension), /Invalid evidence dimension/);
const unsupportedQualified = clone(ledger); Object.assign(unsupportedQualified.records[0].assertions[0],{status:'QUALIFIED',completeDimension:false});
rejects(() => deriveMatrix(inventory,manifest,unsupportedQualified), /QUALIFIED lacks complete assertion/);
const noReason = clone(ledger); Object.assign(noReason.records[0].assertions[0],{status:'NOT_APPLICABLE',reason:''});
rejects(() => deriveMatrix(inventory,manifest,noReason), /NOT_APPLICABLE requires a reason/);
const stale = clone(ledger); stale.records[0].sourceFingerprints['property-registry']='0'.repeat(64);
const staleMatrix=deriveMatrix(inventory,manifest,stale);
assert.ok(staleMatrix.rows.some(row => row.staleSubcases.some(item => item.caseId===stale.records[0].caseId)));
assert.ok(!staleMatrix.rows.some(row => row.historicalSubcases.some(item => item.caseId===stale.records[0].caseId)));
const missingOutcome = clone(ledger); missingOutcome.records[0].assertions=[];
rejects(() => deriveMatrix(inventory,manifest,missingOutcome), /Missing required test outcomes/);
const skipped = clone(ledger); skipped.records[0].execution.outcome='SKIP';
rejects(() => deriveMatrix(inventory,manifest,skipped), /Unexpected fixture skip or failure/);
const missingArtifact = clone(ledger); delete missingArtifact.records[0].execution.artifactId;
rejects(() => deriveMatrix(inventory,manifest,missingArtifact), /Missing required CI evidence metadata/);
const exitedOnly = clone(ledger); exitedOnly.records[0].assertions[0].assertionExecuted=false;
rejects(() => deriveMatrix(inventory,manifest,exitedOnly), /Process exit alone is insufficient/);

const before = readFileSync(new URL('../css-fidelity/evidence-cases.json', import.meta.url), 'utf8');
execFileSync(process.execPath, ['scripts/css-inventory.mjs'], { cwd: new URL('..', import.meta.url) });
const after = readFileSync(new URL('../css-fidelity/evidence-cases.json', import.meta.url), 'utf8');
assert.equal(after, before, 'inventory regeneration must preserve behavioral evidence');
console.log('PASS CSS evidence schema and failure-injection checks (17 cases)');
