#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateArtifactSet, validateLabReport } from './js-differential-lab.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const directory = path.resolve(process.argv[2] ?? 'artifacts/js-fidelity');
const read = name => JSON.parse(readFileSync(path.join(root, name), 'utf8'));
const report = JSON.parse(readFileSync(path.join(directory, 'results.json'), 'utf8'));
const totals = validateLabReport(report, read('docs/js-fidelity/differential-fixtures.json'), read('docs/js-fidelity/wpt-selection.json'), read('docs/js-fidelity/web-api-normative-references.json'));
validateArtifactSet(directory, report);
console.log(`JS0C1_EVIDENCE_VALID cases=${totals.cases} assertions=${totals.assertions} candidate=${report.execution.candidateSha} conformanceFailures=${report.counts.assertionsFailed}`);
