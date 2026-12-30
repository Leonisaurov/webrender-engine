import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sourcePath = path => resolve(root, path);
const read = path => readFileSync(sourcePath(path), 'utf8');
const source = {
  cascade: read('src/engine/css/cascade.ts'),
  supports: read('src/engine/css/supports.ts'),
  gaps: read('src/engine/css/gap-rules.ts'),
};
const sourceRevision = createHash('sha256').update(source.cascade).update(source.supports).update(source.gaps).digest('hex');

function blockAfter(text, marker) {
  const start = text.indexOf(marker);
  if (start < 0) throw new Error(`Source marker not found: ${marker}`);
  const open = text.indexOf('{', start);
  let depth = 0, quote = '', escaped = false;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue; }
    if (ch === '{') depth++;
    if (ch === '}' && --depth === 0) return text.slice(open + 1, i);
  }
  throw new Error(`Unclosed source block: ${marker}`);
}

function quotedStrings(text) {
  return [...text.matchAll(/'((?:\\.|[^'\\])*)'/g)].map(match => match[1]);
}
function listAfter(text, marker) {
  const start = text.indexOf(marker);
  if (start < 0) throw new Error(`Source marker not found: ${marker}`);
  const end = text.indexOf(']);', start);
  if (end < 0) throw new Error(`Unclosed source list: ${marker}`);
  return text.slice(start + marker.length, end);
}

const initialBlock = blockAfter(source.cascade, 'export const INITIAL_VALUES: Record<string, string> =');
const initialKeys = [...initialBlock.matchAll(/'([^']+)'\s*:/g)].map(match => match[1]);
const shorthandBlock = listAfter(source.cascade, 'export const SHORTHANDS = new Set([');
const explicitShorthands = quotedStrings(shorthandBlock);
const gapBlock = listAfter(source.gaps, 'export const gapRuleShorthands = new Map<string, string[]>([');
const gapPairs = [...gapBlock.matchAll(/\['([^']+)'\s*,/g)].map(match => match[1]);
const aliasMatch = source.gaps.match(/export const gapPropertyAliases = \[([^\]]*)\]/);
if (!aliasMatch) throw new Error('Source marker not found: gapPropertyAliases');
const gapAliases = quotedStrings(aliasMatch[1]);
const extraBlock = listAfter(source.supports, 'const additionalProperties = new Set([');
const additionalProperties = quotedStrings(extraBlock);

const uniqueSorted = values => [...new Set(values)].sort((a, b) => a.localeCompare(b, 'en'));
const shorthandNames = uniqueSorted([...explicitShorthands, ...gapPairs]);
const shorthandSet = new Set(shorthandNames);
const longhands = uniqueSorted(initialKeys.filter(name => !shorthandSet.has(name)));
const aliases = uniqueSorted(gapAliases);
const internalKeys = uniqueSorted(initialKeys.filter(name => /^(?:column-height|column-wrap)$/.test(name)));
const extras = uniqueSorted(additionalProperties.filter(name => !initialKeys.includes(name) && !shorthandSet.has(name)));
const canonicalProperties = uniqueSorted([...longhands, ...shorthandNames]);

const sources = {
  initialValues: { file: 'src/engine/css/cascade.ts', symbol: 'INITIAL_VALUES', revision: sourceRevision },
  shorthands: { file: 'src/engine/css/cascade.ts', symbol: 'SHORTHANDS / isShorthand', revision: sourceRevision },
  aliases: { file: 'src/engine/css/gap-rules.ts', symbol: 'gapPropertyAliases / canonicalGapProperty', revision: sourceRevision },
  extraRecognition: { file: 'src/engine/css/supports.ts', symbol: 'additionalProperties / hasSupportedProperty', revision: sourceRevision },
};

const properties = [
  ...longhands.map(name => ({ name, category: internalKeys.includes(name) ? 'internal-implementation-key' : 'canonical-longhand', initialValue: initialBlock.match(new RegExp(`^\\s*'${name.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')}'\\s*:\\s*'([^']*)'`, 'm'))?.[1] ?? null, source: sources.initialValues })),
  ...shorthandNames.map(name => ({ name, category: 'shorthand', expansion: expansionHint(name), source: sources.shorthands })),
  ...aliases.map(name => ({ name, category: 'alias', canonicalName: name.slice(5), source: sources.aliases })),
  ...extras.map(name => ({ name, category: 'additional-recognition-key', source: sources.extraRecognition })),
].sort((a, b) => a.category.localeCompare(b.category, 'en') || a.name.localeCompare(b.name, 'en'));

function expansionHint(name) {
  if (name === 'gap') return ['row-gap', 'column-gap'];
  if (name === 'grid-gap') return ['row-gap', 'column-gap'];
  const sides = new Map([
    ['margin', ['margin-top', 'margin-right', 'margin-bottom', 'margin-left']],
    ['padding', ['padding-top', 'padding-right', 'padding-bottom', 'padding-left']],
    ['inset', ['top', 'right', 'bottom', 'left']],
    ['overflow', ['overflow-x', 'overflow-y']],
    ['flex', ['flex-grow', 'flex-shrink', 'flex-basis']],
    ['flex-flow', ['flex-direction', 'flex-wrap']],
    ['columns', ['column-count', 'column-width']],
    ['container', ['container-name', 'container-type']],
  ]);
  return sides.get(name) ?? null;
}

const inventory = {
  schemaVersion: 1,
  title: 'Aurora CSS source inventory',
  sourceRevision,
  extraction: 'scripts/css-inventory.mjs; exact named declarations from INITIAL_VALUES, SHORTHANDS, gapRuleShorthands, gapPropertyAliases, and supports.ts additionalProperties. No arbitrary string-match inference.',
  sources,
  counts: {
    entries: properties.length,
    canonicalLonghands: longhands.length - internalKeys.length,
    shorthands: shorthandNames.length,
    aliases: aliases.length,
    additionalRecognitionKeys: extras.length,
    internalImplementationKeys: internalKeys.length,
    canonicalNames: canonicalProperties.length - internalKeys.length,
  },
  knownLimitations: [
    'The source exposes no complete property grammar registry. A name in INITIAL_VALUES or additionalProperties establishes a dispatch/default key, not semantic conformance.',
    'Shorthand expansion targets are only emitted for explicitly enumerated static cases; null means the expansion is dynamic or not resolved by this extractor.',
    'Descriptors, selectors, pseudo-classes, pseudo-elements, at-rules, value branches, and units are execution-layer scope and are not counted as standard properties.',
    'The preliminary MDN 355/496 comparison is not reproducible without its exact pinned source snapshot and counting rules; it is not used as a denominator.',
  ],
  properties,
};

const dimensions = ['declarationParsing', 'cssSupports', 'cascadeAndShorthands', 'inheritanceAndDefaults', 'computedValue', 'layoutGeometry', 'painting', 'interactionHitTesting', 'dynamicBehavior'];
const matrix = {
  schemaVersion: 1,
  sourceRevision: inventory.sourceRevision,
  inventoryRevision: 'source-derived-v1',
  dimensions,
  statuses: ['QUALIFIED', 'PARTIAL', 'FAIL', 'UNTESTED', 'NOT_APPLICABLE'],
  entries: properties.map(property => ({
    inventoryId: `${property.category}:${property.name}`,
    property: property.name,
    category: property.category,
    dimensions: Object.fromEntries(dimensions.map(dimension => [dimension, { status: 'UNTESTED', reason: 'CSS-0 source census only; no property-specific production-path assertion mapped.' }])),
  })),
};

function assertStable(data) {
  const ids = data.properties.map(item => `${item.category}:${item.name}`);
  if (new Set(ids).size !== ids.length) throw new Error('Duplicate inventory identifiers');
  if (ids.length === 0) throw new Error('Empty inventory');
  for (let i = 1; i < ids.length; i++) if (ids[i - 1].localeCompare(ids[i], 'en') > 0) throw new Error('Inventory ordering is unstable');
  if (matrix.entries.length !== data.properties.length) throw new Error('Fidelity matrix does not account for every inventory entry');
  for (const entry of matrix.entries) for (const dimension of dimensions) {
    if (!entry.dimensions[dimension] || !['QUALIFIED', 'PARTIAL', 'FAIL', 'UNTESTED', 'NOT_APPLICABLE'].includes(entry.dimensions[dimension].status)) {
      throw new Error(`Missing/invalid fidelity status: ${entry.inventoryId}/${dimension}`);
    }
  }
}
assertStable(inventory);

const out = resolve(root, 'css-fidelity');
mkdirSync(out, { recursive: true });
const generated = new Map([
  ['inventory.json', `${JSON.stringify(inventory, null, 2)}\n`],
  ['fidelity-matrix.json', `${JSON.stringify(matrix, null, 2)}\n`],
]);
const categoryRows = Object.entries(properties.reduce((counts, property) => (counts[property.category] = (counts[property.category] ?? 0) + 1, counts), {})).sort();
const markdown = `# Aurora CSS inventory and fidelity baseline\n\n` +
`Source revision: \`${inventory.sourceRevision}\`\n\nInventory revision: \`source-derived-v1\`\n\n` +
`## Counting rules\n\n` +
`Canonical longhands are keys in \`INITIAL_VALUES\` not present in the source shorthand registry. Shorthands are the explicit \`SHORTHANDS\` set plus statically named gap-rule shorthand entries. Aliases are the explicit \`gapPropertyAliases\` list. Additional recognition keys come from \`supports.ts\` and are kept separate. Two implementation keys (\`column-height\`, \`column-wrap\`) are marked internal because they are not canonical CSS property names. Custom properties are dynamic and excluded.\n\n` +
`The extractor does not scan arbitrary strings. It reads named source declarations and fails if expected source markers or matrix invariants are missing. This is a source census, not an implementation or conformance claim.\n\n` +
`## Totals\n\n` +
`| Category | Count |\n|---|---:|\n${categoryRows.map(([name, count]) => `| ${name} | ${count} |`).join('\n')}\n| **All inventory entries** | **${properties.length}** |\n\n` +
`Canonical-name totals: ${longhands.length - internalKeys.length} canonical longhands, ${shorthandNames.length} shorthands, ${aliases.length} aliases, ${internalKeys.length} internal implementation keys. ${canonicalProperties.length - internalKeys.length} distinct canonical longhand/shorthand names before alias normalization.\n\n` +
`## Preliminary-count reconciliation\n\n` +
`The earlier ~372 total happens to match the 372 source records, but category counts do not reconcile: this extraction has ${longhands.length - internalKeys.length} canonical longhand records, ${shorthandNames.length} shorthand records, ${aliases.length} aliases, and ${internalKeys.length} internal keys. The earlier 302/73 figures differ from this 295/71 classification. Category overlap and separate alias/internal records are reported instead of silently added to a distinct-name total. The 355/496 comparison is not auditable from the repository because the MDN snapshot/revision and inclusion rules were not recorded. It remains an unverified preliminary claim, not a coverage percentage.\n\n` +
`## Evidence status\n\n` +
`Every inventory record has nine independently represented dimensions in \`fidelity-matrix.json\`. At this initial baseline all are \`UNTESTED\`: existing suites are not mapped property-by-property here and passing a related suite is insufficient. This prevents the inventory from implying behavior based on recognition. Exceptions and dimension semantics are described in the matrix schema.\n\n` +
`## Execution-layer map\n\n` +
`| Layer | Current source | Existing evidence available |\n|---|---|---|\n| Tokenization/declarations | \`src/engine/css/tokenizer.ts\`, \`parser.ts\`, \`styledecl.ts\` | \`tests/property-syntax.mjs\`; validates selected @property and CSS.registerProperty paths |\n| Property recognition/supports | \`supports.ts\`, \`cascade.ts\` | property-syntax and existing focused CSS tests; not exhaustive |\n| Shorthand/cascade/defaults | \`cascade.ts\` | focused property/layout tests; no all-entry mapping |\n| Selectors/matching | \`selector.ts\`, \`matcher.ts\` | \`tests/css-nesting.mjs\`, \`tests/css-scope-complex.mjs\`, interaction suite |\n| Layout | \`src/engine/layout/\` | geometry matrix, flex/grid/multicol focused tests |\n| Painting/SVG | \`src/engine/paint/\`, \`src/engine/svg/\` | focused SVG and visual tests |\n| Dynamic invalidation/animation | engine invalidation, animation modules | interactions and animation suites; case mapping remains incomplete |\n\n` +
`## Normative and oracle policy\n\n` +
`No upstream WPT cases are imported or silently fetched by this baseline. Use pinned WPT revisions and the applicable CSSWG specification section when adding case-level evidence. Chromium version, font environment, and runtime are not collected in this source-only inventory; a browser comparison runner must emit these before its evidence can be called reproducible. The historical supports workflow remains a diagnostic for its immutable older target SHAs.\n\n` +
`## Deferred work\n\n` +
`CSS-1 backlog: (1) derive a complete name/alias/shorthand/descriptor registry from actual dispatch and consumer paths; (2) add focused invalid-declaration, supports, cascade precedence, custom-property substitution and computed-value cases with production-path assertions; (3) map those assertions to dimensions and normative references; (4) investigate concrete failures before prioritizing semantics. No CSS-1 behavior changes are included.\n`;
generated.set('README.md', markdown);
if (process.argv.includes('--check')) {
  for (const [name, expected] of generated) {
    const actual = readFileSync(resolve(out, name), 'utf8');
    if (actual !== expected) throw new Error(`Generated CSS baseline is stale: css-fidelity/${name}`);
  }
} else {
  for (const [name, content] of generated) writeFileSync(resolve(out, name), content);
}
console.log(JSON.stringify({ counts: inventory.counts, matrixEntries: matrix.entries.length, output: 'css-fidelity/' }, null, 2));
