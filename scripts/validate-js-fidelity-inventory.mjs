#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const implementation = new Set(['implemented', 'partial', 'absent', 'conditional', 'unknown', 'not-applicable']);
const verification = new Set(['historical-evidence', 'source-inspected', 'dynamically-verified', 'observed-failure', 'native-verification-pending', 'not-executed', 'not-applicable']);

export async function validateInventory(inventory, options = {}) {
  const errors = [];
  const fail = message => errors.push(message);
  if (inventory?.schemaVersion !== 2) fail('schemaVersion must be 2');
  if (!Array.isArray(inventory?.families) || !Array.isArray(inventory?.members) || !Array.isArray(inventory?.generatedTables)) {
    return ['families, members, and generatedTables must be arrays'];
  }
  const familyIds = new Set();
  for (const family of inventory.families) {
    if (!family?.id || !family?.name) fail('family requires id and name');
    if (familyIds.has(family?.id)) fail(`duplicate family id: ${family.id}`);
    familyIds.add(family?.id);
  }
  if (familyIds.size < 7) fail('all seven capability families must be represented');
  if (inventory.members.length === 0) fail('member inventory must not be empty');
  const ids = new Set();
  let interfaces = new Set();
  const tally = values => Object.fromEntries([...new Set(values)].sort().map(value => [value, values.filter(item => item === value).length]));
  const counts = { families: familyIds.size, interfaces: 0, members: inventory.members.length, sharedMembers: 0, webOnlyMembers: 0, androidOnlyMembers: 0, conditionalOrPlatformMembers: 0, notImplementedOnEitherPlatform: 0, testedMembers: 0, dynamicVerificationPending: 0,
    webImplementation: {}, androidImplementation: {}, webVerification: {}, androidVerification: {}, generatedTables: inventory.generatedTables.length };
  const fileCache = new Map();
  async function inspectSource(ref, owner) {
    if (!ref || typeof ref.path !== 'string' || typeof ref.symbol !== 'string' || !Number.isInteger(ref.line) || ref.line < 1) {
      fail(`${owner}: source reference needs path, positive line, and symbol`); return;
    }
    if (path.isAbsolute(ref.path) || ref.path.split(/[\\/]/).includes('..')) { fail(`${owner}: source path must stay inside repository: ${ref.path}`); return; }
    let data = fileCache.get(ref.path);
    if (data === undefined) {
      try { data = await readFile(path.join(repo, ref.path), 'utf8'); }
      catch { fail(`${owner}: missing source path ${ref.path}`); return; }
      fileCache.set(ref.path, data);
    }
    const lines = data.split(/\r?\n/);
    if (ref.line > lines.length) fail(`${owner}: line ${ref.line} outside ${ref.path} (${lines.length} lines)`);
    if (!data.includes(ref.symbol)) fail(`${owner}: source symbol ${JSON.stringify(ref.symbol)} not found in ${ref.path}`);
    else if (ref.line <= lines.length && !lines[ref.line - 1].includes(ref.symbol)) fail(`${owner}: source symbol ${JSON.stringify(ref.symbol)} is not present at ${ref.path}:${ref.line}`);
  }
  async function inspectPlatform(p, owner) {
    if (!p || !implementation.has(p.implementation)) fail(`${owner}: invalid/missing implementation status`);
    if (!p || !verification.has(p.verification)) fail(`${owner}: invalid/missing verification status`);
    if (!Array.isArray(p?.source) || !Array.isArray(p?.tests) || !Array.isArray(p?.limitations)) fail(`${owner}: source, tests, and limitations must be arrays`);
    if (p?.implementation === 'absent' || p?.implementation === 'not-applicable') {
      if ((p.source?.length ?? 0) !== 0) fail(`${owner}: absent/not-applicable platform must not claim implementation source`);
      if (p.verification === 'source-inspected' || p.verification === 'dynamically-verified') fail(`${owner}: absent/not-applicable contradicts verification status`);
    }
    if (p?.implementation !== 'absent' && p?.implementation !== 'not-applicable' && (p?.source?.length ?? 0) === 0) fail(`${owner}: implemented/partial/conditional/unknown needs source evidence`);
    if (['historical-evidence', 'dynamically-verified', 'observed-failure'].includes(p?.verification) && !(p?.tests?.length)) fail(`${owner}: ${p.verification} requires a real test/evidence reference`);
    for (const ref of p?.source ?? []) await inspectSource(ref, owner);
    for (const test of p?.tests ?? []) {
      if (!test || typeof test.path !== 'string' || !test.coverage || !test.assertion || !Number.isInteger(test.line) || test.line < 1) fail(`${owner}: test reference requires path, positive line, coverage, and assertion`);
      else {
        try {
          const text = await readFile(path.join(repo, test.path), 'utf8');
          if (test.line > text.split(/\r?\n/).length) fail(`${owner}: test line ${test.line} outside ${test.path}`);
        }
        catch { fail(`${owner}: missing test path ${test.path}`); }
      }
    }
  }
  for (const member of inventory.members) {
    const owner = `member ${member?.id ?? '<missing id>'}`;
    for (const required of ['id', 'family', 'interface', 'member', 'kind', 'web', 'android', 'normative', 'ownership', 'phase', 'supportedBehavior']) if (member?.[required] === undefined || member?.[required] === '') fail(`${owner}: missing required field ${required}`);
    if (ids.has(member?.id)) fail(`duplicate capability id: ${member.id}`); ids.add(member?.id);
    if (!familyIds.has(member?.family)) fail(`${owner}: unknown parent family ${member?.family}`);
    if (member?.interface) interfaces.add(`${member.family}:${member.interface}`);
    await inspectPlatform(member?.web, `${owner} web`); await inspectPlatform(member?.android, `${owner} android`);
    const w = member?.web?.implementation, a = member?.android?.implementation;
    if (w === 'implemented' && a === 'implemented') counts.sharedMembers++;
    else if (w === 'implemented' && ['absent', 'not-applicable'].includes(a)) counts.webOnlyMembers++;
    else if (a === 'implemented' && ['absent', 'not-applicable'].includes(w)) counts.androidOnlyMembers++;
    if (['conditional', 'partial'].includes(w) || ['conditional', 'partial'].includes(a)) counts.conditionalOrPlatformMembers++;
    if (['absent', 'not-applicable'].includes(w) && ['absent', 'not-applicable'].includes(a)) counts.notImplementedOnEitherPlatform++;
    if ([...(member?.web?.tests ?? []), ...(member?.android?.tests ?? [])].length) counts.testedMembers++;
    if (!['absent', 'not-applicable'].includes(member?.web?.implementation) && !['dynamically-verified', 'not-applicable'].includes(member?.web?.verification)) counts.dynamicVerificationPending++;
    if (!['absent', 'not-applicable'].includes(member?.android?.implementation) && !['dynamically-verified', 'not-applicable'].includes(member?.android?.verification)) counts.dynamicVerificationPending++;
  }
  counts.interfaces = interfaces.size;
  counts.webImplementation = tally(inventory.members.map(m => m.web?.implementation));
  counts.androidImplementation = tally(inventory.members.map(m => m.android?.implementation));
  counts.webVerification = tally(inventory.members.map(m => m.web?.verification));
  counts.androidVerification = tally(inventory.members.map(m => m.android?.verification));
  counts.byFamily = Object.fromEntries([...familyIds].sort().map(family => {
    const rows = inventory.members.filter(member => member.family === family);
    return [family, { members: rows.length, webImplementation: tally(rows.map(m => m.web?.implementation)), androidImplementation: tally(rows.map(m => m.android?.implementation)), webVerification: tally(rows.map(m => m.web?.verification)), androidVerification: tally(rows.map(m => m.android?.verification)), testedMembers: rows.filter(m => m.web.tests.length || m.android.tests.length).length }];
  }));
  const tableIds = new Set();
  for (const table of inventory.generatedTables) {
    const owner = `generated table ${table?.id ?? '<missing id>'}`;
    if (!table?.id || !table.family || !familyIds.has(table.family) || !table.source || !table.universeSource || !table.expansion || !table.platforms || !table.verification) fail(`${owner}: missing required generated-table fields or parent family`);
    if (tableIds.has(table?.id)) fail(`duplicate generated table id: ${table?.id}`); tableIds.add(table?.id);
    await inspectSource(table?.source, owner); await inspectSource(table?.universeSource, owner);
    for (const ref of table?.additionalSources ?? []) await inspectSource(ref, owner);
    for (const p of ['web', 'android']) {
      if (!implementation.has(table?.platforms?.[p])) fail(`${owner}: invalid ${p} implementation status`);
      if (!verification.has(table?.verification?.[p])) fail(`${owner}: invalid ${p} verification status`);
    }
  }
  if (inventory.summary?.generatedByValidator !== true) fail('summary.generatedByValidator must be true');
  if (inventory.summary?.counts) {
    for (const [name, value] of Object.entries(counts)) if (JSON.stringify(inventory.summary.counts[name]) !== JSON.stringify(value)) fail(`inconsistent totals: summary.counts.${name}=${JSON.stringify(inventory.summary.counts[name])} but computed ${JSON.stringify(value)}`);
  } else fail('summary.counts is required');
  return options.returnCounts ? { errors, counts } : errors;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = process.argv[2] ?? 'docs/js-fidelity/inventory.json';
  let parsed;
  try { parsed = JSON.parse(await readFile(path.resolve(repo, file), 'utf8')); }
  catch (error) { console.error(`inventory JSON read/parse failed: ${error.message}`); process.exit(1); }
  const result = await validateInventory(parsed, { returnCounts: true });
  if (result.errors.length) { for (const error of result.errors) console.error(`ERROR ${error}`); process.exit(1); }
  console.log(`JS-FIDELITY-INVENTORY_OK ${JSON.stringify(result.counts)}`);
}
