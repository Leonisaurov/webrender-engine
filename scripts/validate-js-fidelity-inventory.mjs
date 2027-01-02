#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { coreGlobalNames, extractCoreSourceEvidence, validateCoreSourceManifest } from './js-core-source-census.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const implementation = new Set(['implemented', 'partial', 'absent', 'conditional', 'unknown', 'not-applicable']);
const verification = new Set(['historical-evidence', 'source-inspected', 'dynamically-verified', 'observed-failure', 'native-verification-pending', 'not-executed', 'not-applicable']);
const requiredSourceSurfaces = ['JS0A-SURF-ANDROID-BOOTSTRAP','JS0A-SURF-WEB-BOOTSTRAP','JS0A-SURF-WEBGPU','JS0A-SURF-MEDIA','JS0A-SURF-RPC','JS0A-SURF-GEN-CSS','JS0A-SURF-GEN-CANVAS','JS0A-SURF-GEN-OTHER','JS0A-SURF-COLLISION','JS0A-SURF-COVERAGE'];

export function reconcileGeneratedMembers(actual, expected) {
  const duplicates = [...new Set(actual.filter((value, index) => actual.indexOf(value) !== index))].sort();
  const actualSet = new Set(actual), expectedSet = new Set(expected);
  return {
    duplicates,
    missing: [...expectedSet].filter(value => !actualSet.has(value)).sort(),
    unexpected: [...actualSet].filter(value => !expectedSet.has(value)).sort(),
  };
}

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
  if (!Array.isArray(inventory.sourceSurfaces) || !inventory.sourceSurfaces.length) fail('sourceSurfaces must be a nonempty source-census register');
  const surfaceIds = new Set();
  for (const surface of inventory.sourceSurfaces ?? []) {
    if (!surface?.id || !surface?.disposition || !surface?.description) fail('source surface requires id, disposition, and description');
    if (surfaceIds.has(surface?.id)) fail(`duplicate source-surface id: ${surface.id}`);
    surfaceIds.add(surface?.id);
    if (!['closed', 'partial', 'open', 'pending-dynamic', 'not-applicable'].includes(surface?.disposition)) fail(`source surface ${surface?.id}: invalid disposition`);
  }
  for (const id of requiredSourceSurfaces) if (!surfaceIds.has(id)) fail(`missing required source surface ${id}`);
  try {
    const manifest = JSON.parse(await readFile(path.join(repo, 'docs/js-fidelity/core-bootstrap-census.json'), 'utf8'));
    for (const error of await validateCoreSourceManifest(manifest, inventory)) fail(error);
    const sourceEvidence = await extractCoreSourceEvidence();
    for (const name of coreGlobalNames(sourceEvidence)) {
      const member = inventory.members.find(row => row.id === `global.${name}` && row.interface === 'GlobalThis' && row.member === name);
      if (!member) { fail(`core bootstrap global ${name}: missing GlobalThis inventory row`); continue; }
      for (const platform of ['web', 'android']) {
        const present = sourceEvidence[`${platform}Globals`].some(item => item.name === name);
        if (present && !['implemented', 'partial', 'conditional'].includes(member[platform]?.implementation)) fail(`core bootstrap global ${name}: source registration exists but ${platform} inventory says ${member[platform]?.implementation}`);
        if (!present && member[platform]?.implementation === 'implemented') fail(`core bootstrap global ${name}: ${platform} is marked implemented without an extracted registration`);
        if (!present && member[platform]?.implementation === 'absent' && !(member[platform]?.source ?? []).some(ref => ref.evidenceType === 'absence-proof')) fail(`core bootstrap global ${name}: ${platform} absent disposition lacks scoped absence proof`);
      }
    }
  } catch (error) { fail(`core bootstrap census manifest missing or invalid: ${error.message}`); }
  const ids = new Set();
  let interfaces = new Set();
  const tally = values => Object.fromEntries([...new Set(values)].sort().map(value => [value, values.filter(item => item === value).length]));
  const counts = { families: familyIds.size, interfaces: 0, members: inventory.members.length, sharedMembers: 0, webOnlyMembers: 0, androidOnlyMembers: 0, conditionalOrPlatformMembers: 0, notImplementedOnEitherPlatform: 0, testedMembers: 0, dynamicVerificationPending: 0,
    webImplementation: {}, androidImplementation: {}, webVerification: {}, androidVerification: {}, generatedTables: inventory.generatedTables.length,
    memberKinds: {}, aliases: 0, generatedPropertyAccessors: 0, constructors: 0, conditionalMembers: 0, publiclyExposedMembers: 0, internalOnlyMembers: 0, sourceSurfaces: 0, openSourceSurfaces: 0 };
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
    if (ref.binding) {
      const b = ref.binding;
      if (typeof b.owner !== 'string' || typeof b.member !== 'string' || !Array.isArray(b.range) || b.range.length !== 2 || !b.range.every(Number.isInteger) || b.range[0] < 1 || b.range[1] < b.range[0] || b.range[1] > lines.length || typeof b.registration !== 'string') {
        fail(`${owner}: binding provenance requires owner, member, valid source range, and registration`);
      } else {
        if (ref.line < b.range[0] || ref.line > b.range[1]) fail(`${owner}: source line ${ref.line} is outside owner-qualified binding range ${b.range[0]}-${b.range[1]}`);
        const body = lines.slice(b.range[0] - 1, b.range[1]).join('\n');
        if (!body.includes(b.owner)) fail(`${owner}: binding owner ${b.owner} is outside its declared source range`);
        const escaped = b.member.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const directKey = new RegExp(`(?:^|[\\s,{;])(?:async\\s+)?(?:\\*\\s*)?${escaped}\\s*(?:\\(|:|=)`).test(body);
        const quotedKey = new RegExp(`[\\"']${escaped}[\\"']\\s*:`).test(body);
        const shorthandKey = new RegExp(`(?:^|[\\s,{])${escaped}\\s*(?:,|})`).test(body);
        const instanceField = new RegExp(`(?:this|${b.owner})\\.${escaped}\\s*=`).test(body);
        const globalAssignment = new RegExp(`globalThis\\.${escaped}\\s*=`).test(body);
        const quickJsGlobalSet = new RegExp(`(?:ctx\\.)?(?:setProp|setPropD)\\(\\s*global\\s*,\\s*['\"]${escaped}['\"]`).test(body);
        const quickJsGlobalDefine = new RegExp(`(?:ctx\\.)?defineProp\\(\\s*global\\s*,\\s*['\"]${escaped}['\"]`).test(body);
        const definePropertyKey = new RegExp(`Object\\.defineProperty\\(\\s*${b.owner.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}\\s*,\\s*['\\"]${escaped}['\\"]`).test(body);
        if (!directKey && !quotedKey && !shorthandKey && !instanceField && !globalAssignment && !quickJsGlobalSet && !quickJsGlobalDefine && !definePropertyKey) fail(`${owner}: owner-qualified binding key ${b.owner}.${b.member} not found in ${ref.path}:${b.range[0]}-${b.range[1]}`);
        if (!b.registration.trim()) fail(`${owner}: binding registration route is empty`);
      }
    }
  }
  async function inspectPlatform(p, owner) {
    if (!p || !implementation.has(p.implementation)) fail(`${owner}: invalid/missing implementation status`);
    if (!p || !verification.has(p.verification)) fail(`${owner}: invalid/missing verification status`);
    if (!Array.isArray(p?.source) || !Array.isArray(p?.tests) || !Array.isArray(p?.limitations)) fail(`${owner}: source, tests, and limitations must be arrays`);
    if (p?.implementation === 'absent' || p?.implementation === 'not-applicable') {
      if ((p.source?.length ?? 0) !== 0 && !(p.source ?? []).every(ref => ref?.evidenceType === 'absence-proof')) fail(`${owner}: absent/not-applicable source must be explicitly tagged absence-proof`);
      if (p.verification === 'source-inspected' || p.verification === 'dynamically-verified') fail(`${owner}: absent/not-applicable contradicts verification status`);
    }
    if (p?.implementation !== 'absent' && p?.implementation !== 'not-applicable' && (p?.source?.length ?? 0) === 0 && !(p?.implementation === 'unknown' && typeof p?.statusRationale === 'string' && p.statusRationale.trim())) fail(`${owner}: implemented/partial/conditional needs source evidence; unknown without source requires statusRationale`);
    if (p?.verification === 'dynamically-verified' && !(p?.tests ?? []).some(t => t?.evidenceId && t?.candidateSha && t?.outcome && t?.runtimeIdentity)) fail(`${owner}: dynamically-verified requires execution evidenceId, candidateSha, outcome, and runtimeIdentity`);
    if (p?.verification === 'historical-evidence' && !(p?.tests ?? []).some(t => t?.sourceSha)) fail(`${owner}: historical-evidence requires the sourceSha to which it applies`);
    if (p?.verification === 'observed-failure' && !(p?.tests ?? []).some(t => t?.evidenceId && t?.candidateSha && t?.outcome && t?.runtimeIdentity)) fail(`${owner}: observed-failure requires execution evidenceId, candidateSha, outcome, and runtimeIdentity`);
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
    for (const required of ['id', 'family', 'interface', 'member', 'kind', 'web', 'android', 'normative', 'ownership', 'phase', 'supportedBehavior', 'coverageDisposition']) if (member?.[required] === undefined || member?.[required] === '') fail(`${owner}: missing required field ${required}`);
    if (!['assertion-referenced', 'no-known-coverage', 'historical-only'].includes(member?.coverageDisposition)) fail(`${owner}: invalid coverageDisposition`);
    const hasTests = [...(member?.web?.tests ?? []), ...(member?.android?.tests ?? [])].length > 0;
    if ((member?.coverageDisposition === 'assertion-referenced') !== hasTests) fail(`${owner}: coverageDisposition must match member test references`);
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
  counts.memberKinds = tally(inventory.members.map(m => m.kind));
  counts.aliases = inventory.members.filter(m => m.aliasOf).length;
  counts.generatedPropertyAccessors = inventory.members.filter(m => m.kind === 'accessor' && m.interface === 'CSSStyleDeclaration').length;
  counts.constructors = inventory.members.filter(m => m.kind === 'constructor').length;
  counts.conditionalMembers = inventory.members.filter(m => m.web?.implementation === 'conditional' || m.android?.implementation === 'conditional').length;
  counts.publiclyExposedMembers = inventory.members.filter(m => ['implemented', 'partial', 'conditional'].includes(m.web?.implementation) || ['implemented', 'partial', 'conditional'].includes(m.android?.implementation)).length;
  counts.internalOnlyMembers = inventory.members.filter(m => m.publicExposure === 'internal-only').length;
  counts.sourceSurfaces = inventory.sourceSurfaces.length;
  counts.openSourceSurfaces = inventory.sourceSurfaces.filter(s => ['open', 'partial'].includes(s.disposition)).length;
  counts.byFamily = Object.fromEntries([...familyIds].sort().map(family => {
    const rows = inventory.members.filter(member => member.family === family);
    return [family, { members: rows.length, webImplementation: tally(rows.map(m => m.web?.implementation)), androidImplementation: tally(rows.map(m => m.android?.implementation)), webVerification: tally(rows.map(m => m.web?.verification)), androidVerification: tally(rows.map(m => m.android?.verification)), testedMembers: rows.filter(m => m.web.tests.length || m.android.tests.length).length }];
  }));
  const tableIds = new Set();
  for (const table of inventory.generatedTables) {
    const owner = `generated table ${table?.id ?? '<missing id>'}`;
    if (!table?.id || !table.family || !familyIds.has(table.family) || !table.source || !table.universeSource || !table.expansion || !table.platforms || !table.verification) fail(`${owner}: missing required generated-table fields or parent family`);
    if (!['reconciled', 'partial', 'open'].includes(table?.auditDisposition)) fail(`${owner}: auditDisposition must be reconciled, partial, or open`);
    if (['partial', 'open'].includes(table?.auditDisposition) && !table?.auditNote) fail(`${owner}: open generated-table audit requires an auditNote`);
    if (table?.auditDisposition === 'reconciled' && !(table?.sourceRegistries?.length)) fail(`${owner}: reconciled generated table requires sourceRegistries`);
    if (tableIds.has(table?.id)) fail(`duplicate generated table id: ${table?.id}`); tableIds.add(table?.id);
    await inspectSource(table?.source, owner); await inspectSource(table?.universeSource, owner);
    for (const ref of table?.additionalSources ?? []) await inspectSource(ref, owner);
    for (const p of ['web', 'android']) {
      if (!implementation.has(table?.platforms?.[p])) fail(`${owner}: invalid ${p} implementation status`);
      if (!verification.has(table?.verification?.[p])) fail(`${owner}: invalid ${p} verification status`);
    }
    for (const registry of table?.sourceRegistries ?? []) {
      const registryOwner = `${owner} registry ${registry?.id ?? '<missing id>'}`;
      if (!registry?.id || !registry?.path || !registry?.variable || !registry?.interface || !registry?.kind || !['web', 'android'].includes(registry?.platform)) { fail(`${registryOwner}: missing extraction and ownership fields`); continue; }
      let source;
      try { source = await readFile(path.join(repo, registry.path), 'utf8'); }
      catch { fail(`${registryOwner}: missing source file ${registry.path}`); continue; }
      const escapedVariable = registry.variable.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const arr = source.match(new RegExp(`(?:const|let)\\s+${escapedVariable}\\s*=\\s*new Set\\(\\s*\\[([^\\]]*)\\]\\s*\\)`));
      let actual;
      if (registry.encoding === 'space-list') { const match = source.match(new RegExp(`(?:const|let)\\s+${escapedVariable}\\s*=\\s*new Set\\(\\s*'([^']*)'\\.split\\(' '\\)\\s*\\)`)); actual = match ? match[1].split(' ').filter(Boolean) : null; }
      else if (registry.encoding === 'quoted-array') actual = arr ? [...arr[1].matchAll(/["']([^"']+)["']/g)].map(m => m[1]) : null;
      else actual = null;
      if (!actual) { fail(`${registryOwner}: cannot extract declared ${registry.encoding} source registry`); continue; }
      const expected = inventory.members.filter(m => m.interface === registry.interface && m.kind === registry.kind && ['implemented', 'partial', 'conditional'].includes(m[registry.platform]?.implementation)).map(m => m.member).sort();
      const diff = reconcileGeneratedMembers(actual, expected);
      if (diff.duplicates.length) fail(`${registryOwner}: duplicate source members: ${diff.duplicates.join(', ')}`);
      if (diff.missing.length) fail(`${registryOwner}: missing inventory members: ${diff.missing.join(', ')}`);
      if (diff.unexpected.length) fail(`${registryOwner}: unexpected source members: ${diff.unexpected.join(', ')}`);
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
