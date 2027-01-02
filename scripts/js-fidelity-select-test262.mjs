#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const corpusArg = process.argv.find((arg, index) => process.argv[index - 1] === '--corpus');
const outputArg = process.argv.find((arg, index) => process.argv[index - 1] === '--output') ?? 'docs/js-fidelity/test262-selection.json';
if (!corpusArg) throw new Error('usage: node scripts/js-fidelity-select-test262.mjs --corpus DIR [--output FILE]');
const corpus = path.resolve(corpusArg);
const pinnedRevision = '3bdf15a6e251c469fea90cc613486b84272785a7';
const limitPerGroup = 20;
const excludedFlags = new Set(['module', 'CanBlockIsTrue', 'CanBlockIsFalse']);
const excludedFeaturePatterns = [
  /^Intl(?:\.|$)/, /^Temporal(?:\.|$)/, /^ShadowRealm(?:\.|$)/,
  /^(?:SharedArrayBuffer|Atomics)(?:\.|$)/, /^(?:WeakRef|FinalizationRegistry)(?:\.|$)/,
  /resizable-arraybuffer|growable-sharedarraybuffer|Float16Array|ArrayBuffer\.transfer|ArrayBuffer\.transferToFixedLength/i,
];
const groups = [
  ['language-expressions', p => p.startsWith('test/language/expressions/')],
  ['language-statements', p => p.startsWith('test/language/statements/') || p.startsWith('test/language/statementList/')],
  ['functions-closures-and-scope', p => /^(test\/language\/(?:function-code|arguments-object|rest-parameters|block-scope|destructuring|directive-prologue)\/)/.test(p)],
  ['classes-and-inheritance', p => p.startsWith('test/language/expressions/class/') || /test\/built-ins\/(?:Function|Object)\/.*(?:class|constructor)/i.test(p)],
  ['descriptors-and-accessors', p => /test\/built-ins\/Object\/(?:defineProperty|defineProperties|getOwnPropertyDescriptor|getOwnPropertyDescriptors|propertyIsEnumerable)\//.test(p) || p.startsWith('test/language/expressions/property-accessors/')],
  ['object-reflect-proxy', p => /test\/built-ins\/(?:Object|Reflect|Proxy)\//.test(p)],
  ['arrays-and-data', p => /test\/built-ins\/(?:Array|String|Map|Set|ArrayBuffer|DataView|TypedArray(?:Constructors)?|Uint8Array)\//.test(p)],
  ['json', p => p.startsWith('test/built-ins/JSON/')],
  ['math', p => p.startsWith('test/built-ins/Math/')],
  ['regexp', p => p.startsWith('test/built-ins/RegExp/')],
  ['promises', p => p.startsWith('test/built-ins/Promise/')],
  ['async-functions-and-await', p => /async-function|async-arrow-function|expressions\/await|built-ins\/AsyncFunction/.test(p)],
  ['exceptions', p => /test\/built-ins\/(?:Error|NativeErrors)\//.test(p) || /test\/language\/statements\/throw/.test(p)],
];

function frontmatter(source) {
  const match = source.match(/\/\*---\s*\n([\s\S]*?)\n---\*\//);
  if (!match) return null;
  const lines = match[1].split(/\r?\n/);
  const lists = {};
  const scalars = {};
  for (let i = 0; i < lines.length; i++) {
    const head = lines[i].match(/^([A-Za-z][A-Za-z0-9_-]*):(?:\s*(.*))?$/);
    if (!head) continue;
    const key = head[1], tail = (head[2] ?? '').trim();
    if (tail.startsWith('[') && tail.endsWith(']')) lists[key] = tail.slice(1, -1).split(',').map(x => x.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
    else if (tail) scalars[key] = tail.replace(/^['"]|['"]$/g, '');
    else {
      const values = [];
      let j = i + 1;
      for (; j < lines.length && /^\s+-\s+/.test(lines[j]); j++) values.push(lines[j].replace(/^\s+-\s+/, '').trim().replace(/^['"]|['"]$/g, ''));
      if (values.length) { lists[key] = values; i = j - 1; }
      else {
        for (; j < lines.length && /^\s+\S/.test(lines[j]); j++) {
          const nested = lines[j].match(/^\s+([A-Za-z][A-Za-z0-9_-]*):\s*(.*?)\s*$/);
          if (nested) scalars[`${key}.${nested[1]}`] = nested[2].replace(/^['"]|['"]$/g, '');
        }
        i = j - 1;
      }
    }
  }
  return { lists, scalars };
}

async function walk(dir) {
  const output = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const absolute = path.join(dir, entry.name);
    if (entry.isDirectory()) output.push(...await walk(absolute));
    else if (entry.isFile() && entry.name.endsWith('.js')) output.push(absolute);
  }
  return output;
}

const candidates = [];
for (const absolute of await walk(path.join(corpus, 'test'))) {
  const testPath = path.relative(corpus, absolute).split(path.sep).join('/');
  const group = groups.find(([, matches]) => matches(testPath))?.[0];
  if (!group) continue;
  const source = await readFile(absolute, 'utf8');
  const metadata = frontmatter(source);
  if (!metadata) continue;
  const hostUnsupported = /\$262\s*\.|\b(?:setTimeout|setInterval|clearTimeout|clearInterval)\s*\(/;
  if (hostUnsupported.test(source)) continue;
  const flags = metadata.lists.flags ?? [];
  const features = metadata.lists.features ?? [];
  if (flags.some(flag => excludedFlags.has(flag))) continue;
  if (features.some(feature => excludedFeaturePatterns.some(pattern => pattern.test(feature)))) continue;
  let unsupportedInclude = false;
  for (const include of metadata.lists.includes ?? []) {
    try { if (hostUnsupported.test(await readFile(path.join(corpus, 'harness', include), 'utf8'))) unsupportedInclude = true; }
    catch { unsupportedInclude = true; }
  }
  if (unsupportedInclude) continue;
  if (metadata.scalars['negative.phase'] === 'resolution') continue;
  const contentHash = createHash('sha256').update(source).digest('hex');
  const tieBreak = createHash('sha256').update(`${pinnedRevision}\0${group}\0${testPath}`).digest('hex');
  candidates.push({ group, path: testPath, contentSha256: contentHash, flags, includes: metadata.lists.includes ?? [], features, negative: metadata.scalars['negative.phase'] ? { phase: metadata.scalars['negative.phase'], type: metadata.scalars['negative.type'] ?? null } : null, tieBreak });
}

const selected = [];
const groupCounts = {};
for (const [group] of groups) {
  const bucket = candidates.filter(item => item.group === group && item.negative?.phase !== 'runtime').sort((a, b) => a.tieBreak.localeCompare(b.tieBreak)).slice(0, limitPerGroup);
  for (const item of bucket) { delete item.tieBreak; item.selectionGroup = group; selected.push(item); }
  groupCounts[group] = bucket.length;
}
const runtimeNegative = candidates.filter(item => item.negative?.phase === 'runtime').sort((a, b) => a.tieBreak.localeCompare(b.tieBreak)).slice(0, limitPerGroup);
for (const item of runtimeNegative) { delete item.tieBreak; item.selectionGroup = 'negative-runtime-cases'; selected.push(item); }
groupCounts['negative-runtime-cases'] = runtimeNegative.length;
selected.sort((a, b) => a.path.localeCompare(b.path));
const manifest = {
  schemaVersion: 1,
  corpus: { repository: 'https://github.com/tc39/test262.git', revision: pinnedRevision },
  rules: {
    limitPerGroup,
    deterministicOrder: 'ascending SHA-256 of pinnedRevision + NUL + group + NUL + testPath; final manifest sorted by path',
    groups: [...groups.map(([id]) => id), 'negative-runtime-cases'],
    excludedFlags: [...excludedFlags].sort(),
    excludedFeaturePatterns: excludedFeaturePatterns.map(pattern => pattern.source),
    excludedHostSourcePatterns: ['\\$262\\s*\\.', '\\b(?:setTimeout|setInterval|clearTimeout|clearInterval)\\s*\\('],
    excludedNegativePhases: ['resolution'],
    variants: 'onlyStrict => strict; noStrict => sloppy; otherwise strict and sloppy; async is driven by Test262 $DONE; modules are excluded because Aurora RELEASE_SYNC page eval does not support module execution',
  },
  counts: { selectedSourceFiles: selected.length, byGroup: groupCounts },
  tests: selected,
};
await mkdir(path.dirname(path.resolve(outputArg)), { recursive: true });
await writeFile(path.resolve(outputArg), JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify(manifest.counts));
