import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const load = name => JSON.parse(readFileSync(resolve(root, name), 'utf8'));
const hash = value => createHash('sha256').update(value).digest('hex');
export const DIMENSIONS = ['parse-validation','css-supports','cascade-precedence','inheritance-defaults','computed-value','layout-geometry','painting','interaction-hit-testing','dynamic-behavior'];
export const STATUSES = ['QUALIFIED','PARTIAL','FAIL','UNTESTED','NOT_APPLICABLE'];

export function validateInputs(inventory, manifest) {
  const entries = [...inventory.properties, ...inventory.nonPropertySurfaces];
  const ids = [...inventory.properties.map(entry => `${entry.category}:${entry.name}`), ...inventory.nonPropertySurfaces.map(entry => entry.id)];
  if (new Set(ids).size !== ids.length) throw new Error('Duplicate inventory identifiers');
  if (inventory.counts.propertyRecords !== inventory.properties.length || inventory.counts.totalRecords !== entries.length) throw new Error('Inconsistent inventory category totals');
  const categories = Object.fromEntries(entries.reduce((map,entry)=>map.set(entry.category,(map.get(entry.category)??0)+1),new Map()));
  if (JSON.stringify(Object.fromEntries(Object.entries(inventory.categories).sort())) !== JSON.stringify(Object.fromEntries(Object.entries(categories).sort()))) throw new Error('Inconsistent inventory category totals');
  if (!manifest.groups.length || new Set(manifest.groups.map(group=>group.id)).size !== manifest.groups.length) throw new Error('Missing or duplicate source declaration groups');
  const sourcePaths = new Set();
  for (const group of manifest.groups) {
    if (!group.files.length || !/^[a-f0-9]{64}$/.test(group.fingerprint)) throw new Error(`Missing source declaration for group ${group.id}`);
    for (const file of group.files) {
      if (!file.path || !/^[a-f0-9]{64}$/.test(file.sha256)) throw new Error(`Invalid source declaration in ${group.id}`);
      sourcePaths.add(file.path);
    }
  }
  for (const entry of entries) {
    const paths = entry.source?.paths ?? (entry.source?.path ? [entry.source.path] : []);
    if (!paths.length || paths.some(path=>!sourcePaths.has(path))) throw new Error(`Missing source declaration for inventory entry ${entry.name ?? entry.id}`);
  }
  for (const group of inventory.sourceGroups) {
    const match = manifest.groups.find(item=>item.id===group.id);
    if (!match || match.fingerprint !== group.fingerprint) throw new Error(`Inventory source group drift: ${group.id}`);
  }
}

export function deriveMatrix(inventory, manifest, ledger) {
  if (!inventory.properties.length && !inventory.nonPropertySurfaces.length) throw new Error('Empty inventory selection');
  validateInputs(inventory, manifest);
  const inventoryIds = new Set([
    ...inventory.properties.map(entry => `${entry.category}:${entry.name}`),
    ...inventory.nonPropertySurfaces.map(entry => entry.id),
  ]);
  const groupFingerprints = new Map(manifest.groups.map(group => [group.id, group.fingerprint]));
  if (!inventory.properties.length || !inventory.nonPropertySurfaces.length) throw new Error('Empty inventory selection');
  if (!ledger.records.length) throw new Error('Empty evidence case selection');
  if (new Set(ledger.records.map(record => record.caseId)).size !== ledger.records.length) throw new Error('Duplicate case identifiers');
  const assertionIds = new Set();
  const rows = new Map();
  const allEntries = [...inventory.properties.map(property => ({ id:`${property.category}:${property.name}` })), ...inventory.nonPropertySurfaces.map(entry => ({ id:entry.id }))];
  for (const entry of allEntries) for (const dimension of DIMENSIONS) {
    const id = entry.id;
    rows.set(`${id}\0${dimension}`, { inventoryId:id, dimension, status:'UNTESTED', currentSubcases:[], historicalSubcases:[], staleSubcases:[], reasons:[] });
  }
  for (const record of ledger.records) {
    if (!record.caseId || !record.fixture || !record.fixtureSha256 || record.fixtureSha256 === 'pending') throw new Error(`Missing fixture provenance: ${record.caseId ?? '<unknown>'}`);
    if (!Array.isArray(record.assertions) || !record.assertions.length) throw new Error(`Missing required test outcomes: ${record.caseId}`);
    if (!record.execution || !record.execution.runId || !record.execution.artifactId || !record.execution.checkoutSha) throw new Error(`Missing required CI evidence metadata: ${record.caseId}`);
    if (record.execution.outcome !== 'PASS') throw new Error(`Unexpected fixture skip or failure: ${record.caseId}: ${record.execution.outcome}`);
    if (record.sourceGroups.some(id => !groupFingerprints.has(id))) throw new Error(`Unknown source group in ${record.caseId}`);
    const stale = record.sourceGroups.some(id => record.sourceFingerprints?.[id] !== groupFingerprints.get(id));
    for (const assertion of record.assertions) {
      if (!assertion.id || assertionIds.has(assertion.id)) throw new Error(`Duplicate or missing assertion identifier: ${assertion.id}`);
      assertionIds.add(assertion.id);
      if (!DIMENSIONS.includes(assertion.dimension)) throw new Error(`Invalid evidence dimension: ${assertion.id}`);
      if (!STATUSES.includes(assertion.status)) throw new Error(`Invalid evidence status: ${assertion.id}`);
      if (!assertion.inventoryIds?.length) throw new Error(`Empty inventory selection: ${assertion.id}`);
      if (!assertion.assertionExecuted) throw new Error(`Process exit alone is insufficient; assertion did not execute: ${assertion.id}`);
      for (const id of assertion.inventoryIds) {
        if (!inventoryIds.has(id)) throw new Error(`Unresolved inventory reference ${id} in ${assertion.id}`);
        const key = `${id}\0${assertion.dimension}`;
        if (!rows.has(key)) throw new Error(`Missing applicable matrix dimension ${key}`);
      }
      if (assertion.status === 'NOT_APPLICABLE' && !assertion.reason?.trim()) throw new Error(`NOT_APPLICABLE requires a reason: ${assertion.id}`);
      if (assertion.status === 'QUALIFIED' && !(assertion.assertionExecuted && assertion.assertionPassed && assertion.completeDimension && assertion.expected && assertion.observed)) {
        throw new Error(`QUALIFIED lacks complete assertion evidence: ${assertion.id}`);
      }
      if (assertion.status === 'PARTIAL' && !(assertion.assertionExecuted && assertion.assertionPassed && assertion.expected && assertion.observed)) throw new Error(`PARTIAL lacks executed expected/observed evidence: ${assertion.id}`);
      if (assertion.status === 'FAIL' && !(assertion.assertionExecuted && assertion.assertionPassed === false && assertion.expected && assertion.observed)) throw new Error(`FAIL lacks executed discrepancy evidence: ${assertion.id}`);
      for (const id of assertion.inventoryIds) {
        const row = rows.get(`${id}\0${assertion.dimension}`);
        const evidence = { assertionId:assertion.id, caseId:record.caseId, status:assertion.status, historical:record.historical, completeDimension:assertion.completeDimension === true, reason:assertion.reason, expected:assertion.expected, observed:assertion.observed, limitations:assertion.limitations ?? [] };
        if (stale) row.staleSubcases.push(evidence);
        else if (record.historical) row.historicalSubcases.push(evidence);
        else row.currentSubcases.push(evidence);
      }
    }
  }
  for (const row of rows.values()) {
    const current = row.currentSubcases;
    if (current.some(item => item.status === 'FAIL')) row.status = 'FAIL';
    else if (current.some(item => item.status === 'QUALIFIED' && item.completeDimension)) row.status = 'QUALIFIED';
    else if (current.some(item => item.status === 'PARTIAL' || item.status === 'QUALIFIED')) row.status = 'PARTIAL';
    else if (current.length && current.every(item => item.status === 'NOT_APPLICABLE')) row.status = 'NOT_APPLICABLE';
    const historical = row.historicalSubcases;
    if (historical.some(item => item.status === 'FAIL')) row.historicalStatus = 'FAIL';
    else if (historical.some(item => item.status === 'PARTIAL' || item.status === 'QUALIFIED')) row.historicalStatus = 'PARTIAL';
    else if (historical.length && historical.every(item => item.status === 'NOT_APPLICABLE')) row.historicalStatus = 'NOT_APPLICABLE';
  }
  return { schemaVersion:1, sourceDigest:inventory.sourceDigest, evidenceCaseCount:ledger.records.length, assertionCount:assertionIds.size, dimensions:DIMENSIONS, aggregation:'Current evidence only establishes current status. Historical subcases remain visible and separately aggregated. Stale source-linked evidence is retained but excluded. Scoped passing evidence aggregates to PARTIAL; QUALIFIED requires an explicit complete-dimension assertion.', rows:[...rows.values()].sort((a,b)=>a.inventoryId.localeCompare(b.inventoryId,'en') || a.dimension.localeCompare(b.dimension,'en')) };
}

const inventory = load('css-fidelity/inventory.json');
const manifest = load('css-fidelity/source-surface-manifest.json');
const ledger = load('css-fidelity/evidence-cases.json');
const matrix = deriveMatrix(inventory, manifest, ledger);
const output = resolve(root, 'css-fidelity/fidelity-matrix.json');
if (process.argv.includes('--check')) {
  if (readFileSync(output, 'utf8') !== `${JSON.stringify(matrix,null,2)}\n`) throw new Error('Derived fidelity matrix is stale');
} else writeFileSync(output, `${JSON.stringify(matrix,null,2)}\n`);
console.log(JSON.stringify({ cases:matrix.evidenceCaseCount, assertions:matrix.assertionCount, dimensions:matrix.dimensions.length, rows:matrix.rows.length, historicalSubcases:matrix.rows.reduce((n,row)=>n+row.historicalSubcases.length,0), staleSubcases:matrix.rows.reduce((n,row)=>n+row.staleSubcases.length,0) },null,2));
