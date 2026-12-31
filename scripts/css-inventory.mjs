import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = path => readFileSync(resolve(root, path), 'utf8');
const sha256 = value => createHash('sha256').update(value).digest('hex');
const spec = JSON.parse(read('css-fidelity/source-surface-spec.json'));

function blockAfter(text, marker) {
  const start = text.indexOf(marker);
  if (start < 0) throw new Error(`Source marker not found: ${marker}`);
  const open = text.indexOf('{', start);
  if (open < 0) throw new Error(`Source block opener not found: ${marker}`);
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
    else if (ch === '}' && --depth === 0) return text.slice(open + 1, i);
  }
  throw new Error(`Unclosed source block: ${marker}`);
}

function listAfter(text, marker) {
  const start = text.indexOf(marker);
  if (start < 0) throw new Error(`Source marker not found: ${marker}`);
  const end = text.indexOf(']);', start);
  if (end < 0) throw new Error(`Unclosed source list: ${marker}`);
  return text.slice(start + marker.length, end);
}

function quotedStrings(text) {
  return [...text.matchAll(/'((?:\\.|[^'\\])*)'/g)].map(match => match[1]);
}
const uniqueSorted = values => [...new Set(values)].sort((a, b) => a.localeCompare(b, 'en'));

const sourceGroups = spec.groups.map(group => {
  const files = group.files.map(path => {
    const content = read(path);
    return { path, sha256: sha256(content), bytes: Buffer.byteLength(content) };
  }).sort((a, b) => a.path.localeCompare(b.path, 'en'));
  for (const symbol of group.symbols) {
    if (!files.some(file => read(file.path).includes(symbol))) {
      throw new Error(`Missing declared source marker ${JSON.stringify(symbol)} in group ${group.id}`);
    }
  }
  return {
    id: group.id,
    area: group.area,
    auditStatus: group.auditStatus,
    notes: group.notes,
    files,
    fingerprint: sha256(files.map(file => `${file.path}\0${file.sha256}`).join('\n')),
  };
});

const cascade = read('src/engine/css/cascade.ts');
const supports = read('src/engine/css/supports.ts');
const gapSource = read('src/engine/css/gap-rules.ts');
const parser = read('src/engine/css/parser.ts');
const selector = read('src/engine/css/selector.ts');
const values = read('src/engine/css/values.ts');
const counterStyles = read('src/engine/css/counter-styles.ts');

const initialBlock = blockAfter(cascade, 'export const INITIAL_VALUES: Record<string, string> =');
const initialPairs = [...initialBlock.matchAll(/'([^']+)'\s*:\s*'([^']*)'/g)].map(match => [match[1], match[2]]);
const initialValues = new Map(initialPairs);
if (!initialPairs.length || new Set(initialPairs.map(([name]) => name)).size !== initialPairs.length) throw new Error('INITIAL_VALUES is empty or has duplicate property keys');
const inheritedNames = new Set(quotedStrings(listAfter(cascade, 'const INHERITED = new Set([')));
const shorthandNamesFromSet = quotedStrings(listAfter(cascade, 'export const SHORTHANDS = new Set(['));
const gapList = listAfter(gapSource, 'export const gapRuleShorthands = new Map<string, string[]>([');
const gapDirect = [...gapList.matchAll(/^\s*\['([^']+)'\s*,/gm)].map(match => match[1]);
const gapComponentsMatch = gapList.match(/\.\.\.\(\[([^\]]+)\]\s+as const\)\.map/);
if (!gapComponentsMatch) throw new Error('Could not resolve generated gap-rule shorthand component names');
const generatedGapShorthands = quotedStrings(gapComponentsMatch[1]).map(component => `rule-${component}`);
const gapShorthands = uniqueSorted([...gapDirect, ...generatedGapShorthands]);
const aliasMatch = gapSource.match(/export const gapPropertyAliases = \[([^\]]*)\]/);
if (!aliasMatch) throw new Error('Source marker not found: gapPropertyAliases');
const aliases = uniqueSorted(quotedStrings(aliasMatch[1]));
const extras = uniqueSorted(quotedStrings(listAfter(supports, 'const additionalProperties = new Set(['))
  .filter(name => !initialValues.has(name) && !aliases.includes(name)));

const draftPropertyInfo = new Map([
  ['column-height', { specification: 'CSS Multi-column Layout Level 2 Editor’s Draft', anchor: '#ch', status: 'draft' }],
  ['column-wrap', { specification: 'CSS Multi-column Layout Level 2 Editor’s Draft', anchor: '#cwr', status: 'proposed-draft; open issue 11754' }],
]);
for (const name of draftPropertyInfo.keys()) if (!initialValues.has(name)) throw new Error(`Expected draft property is absent from INITIAL_VALUES: ${name}`);

const wideLonghandsBlock = blockAfter(cascade, 'const longhands: Record<string, string[]> =');
const expansionTargets = new Map();
for (const match of wideLonghandsBlock.matchAll(/(?:'([^']+)'|([\w-]+))\s*:\s*\[([^\]]*)\]/g)) {
  expansionTargets.set(match[1] ?? match[2], quotedStrings(match[3]));
}
const sides = ['top', 'right', 'bottom', 'left'];
const borderTargets = sides.flatMap(side => [`border-${side}-width`, `border-${side}-style`, `border-${side}-color`]);
const borderKinds = ['width', 'style', 'color'];
for (const kind of borderKinds) expansionTargets.set(`border-${kind}`, sides.map(side => `border-${side}-${kind}`));
for (const side of sides) expansionTargets.set(`border-${side}`, [`border-${side}-width`, `border-${side}-style`, `border-${side}-color`]);
expansionTargets.set('border', borderTargets);
expansionTargets.set('marker', ['marker-start', 'marker-mid', 'marker-end']);
const gapExpansion = new Map();
for (const match of gapList.matchAll(/^\s*\['([^']+)'\s*,\s*\[([^\]]*)\]/gm)) {
  const targets = quotedStrings(match[2]);
  if (targets.length) gapExpansion.set(match[1], targets);
}
for (const component of quotedStrings(gapComponentsMatch[1])) gapExpansion.set(`rule-${component}`, [`column-rule-${component}`, `row-rule-${component}`]);
gapExpansion.set('column-rule', quotedStrings(gapComponentsMatch[1]).map(component => `column-rule-${component}`));
gapExpansion.set('row-rule', quotedStrings(gapComponentsMatch[1]).map(component => `row-rule-${component}`));
expansionTargets.set('rule', ['column-rule-width', 'column-rule-style', 'column-rule-color', 'row-rule-width', 'row-rule-style', 'row-rule-color']);
for (const [name, targets] of gapExpansion) expansionTargets.set(name, targets);

const shorthandNames = uniqueSorted([...shorthandNamesFromSet, ...gapShorthands]);
const specialDynamicTargets = {
  all: { mode: 'all-initial-value-properties-except', excluded: ['direction', 'unicode-bidi'], sourceSymbol: 'expandWideDeclaration: prop === all' },
};
const shorthands = shorthandNames.map(name => {
  const targets = expansionTargets.get(name);
  if (!targets?.length && !specialDynamicTargets[name]) throw new Error(`No verified expansion target or explicit dynamic algorithm for shorthand ${name}`);
  if (targets?.some(target => !initialValues.has(target))) throw new Error(`Shorthand ${name} points to a property absent from INITIAL_VALUES`);
  return {
    name,
    category: 'shorthand',
    expansion: specialDynamicTargets[name] ?? { mode: 'fixed-target-list', targets, sourceSymbol: 'expandWideDeclaration / expandShorthand' },
    source: { paths: ['src/engine/css/cascade.ts', 'src/engine/css/gap-rules.ts'], symbols: ['SHORTHANDS', 'expandShorthand', 'expandWideDeclaration', 'gapRuleShorthands'] },
  };
});

const ordinaryLonghands = [...initialValues.keys()].filter(name => !shorthandNames.includes(name) && !draftPropertyInfo.has(name));
const propertyEntries = [
  ...ordinaryLonghands.map(name => ({
    name, category: 'canonical-longhand', initialValue: initialValues.get(name), inherited: inheritedNames.has(name),
    source: { path: 'src/engine/css/cascade.ts', symbols: ['INITIAL_VALUES', 'INHERITED'] },
  })),
  ...[...draftPropertyInfo].map(([name, specInfo]) => ({
    name, category: 'draft-property', initialValue: initialValues.get(name), inherited: inheritedNames.has(name),
    specification: specInfo, source: { path: 'src/engine/css/cascade.ts', symbols: ['INITIAL_VALUES', 'supports.ts:engineAcceptsValue', 'layout.ts:columnHeightRaw/columnWrap'] },
  })),
  ...shorthands,
  ...aliases.map(name => ({ name, category: 'alias', canonicalName: name.slice(5), source: { path: 'src/engine/css/gap-rules.ts', symbols: ['gapPropertyAliases', 'canonicalGapProperty'] } })),
  ...extras.map(name => ({ name, category: 'additional-recognition-key', source: { path: 'src/engine/css/supports.ts', symbols: ['additionalProperties', 'hasSupportedProperty'] } })),
].sort((a, b) => a.category.localeCompare(b.category, 'en') || a.name.localeCompare(b.name, 'en'));

const atRuleBranchNames = uniqueSorted([...parser.matchAll(/atName === '([^']+)'/g)].map(match => `@${match[1]}`));
const atRuleStatements = ['@import', '@namespace', '@charset', '@layer'];
const atRules = uniqueSorted([...atRuleBranchNames, ...atRuleStatements]);
const pseudoClasses = quotedStrings(listAfter(supports, 'const selectorPseudoClasses = new Set(['));
const pseudoElements = quotedStrings(listAfter(supports, 'const selectorPseudoElements = new Set(['));
const parsedPseudoElements = quotedStrings(listAfter(selector, 'const PSEUDO_ELEMENTS = new Set(['));
const combinatorMatch = selector.match(/export type Combinator = ([^;]+);/);
if (!combinatorMatch) throw new Error('Could not find Combinator union');
const combinators = quotedStrings(combinatorMatch[1]);
const fontFaceStart = parser.indexOf('function parseFontFace(block: string): FontFaceRule | null');
const fontFaceEnd = parser.indexOf('function parsePropertyRule(', fontFaceStart);
if (fontFaceStart < 0 || fontFaceEnd < 0) throw new Error('Could not bound parseFontFace source');
const fontFaceBody = parser.slice(fontFaceStart, fontFaceEnd);
const fontFaceDescriptors = uniqueSorted([...fontFaceBody.matchAll(/case '([^']+)':/g)].map(match => match[1]));
const counterBody = blockAfter(counterStyles, 'export function parseCounterStyleRule(');
const counterStyleDescriptors = uniqueSorted([...counterBody.matchAll(/case '([^']+)':/g)].map(match => match[1]));
const propertyDescriptors = ['syntax', 'inherits', 'initial-value'];
const calcBlock = listAfter(values, 'const supported = new Set([');
const calcFunctions = uniqueSorted(['calc', ...quotedStrings(calcBlock)]);
const wideKeywords = uniqueSorted(quotedStrings(listAfter(cascade, 'const CSS_WIDE_KEYWORDS = new Set([')));
const unitsMatch = values.match(/\(px\|([^)]*)\)/);
if (!unitsMatch) throw new Error('Could not resolve length unit alternatives from parseLengthValueUncached');
const lengthUnitTokens = uniqueSorted(['px', ...unitsMatch[1].split('|').filter(unit => unit !== '%').map(unit => unit.toLowerCase())]);

const surfaceEntries = [
  ...atRules.map(name => ({ id: `at-rule:${name}`, category: 'at-rule', name, source: { path: 'src/engine/css/parser.ts', symbols: ['parseStylesheet', 'parseImportRule'] } })),
  ...fontFaceDescriptors.map(name => ({ id: `descriptor:@font-face/${name}`, category: 'descriptor', name, parent: '@font-face', source: { path: 'src/engine/css/parser.ts', symbol: 'parseFontFace' } })),
  ...propertyDescriptors.map(name => ({ id: `descriptor:@property/${name}`, category: 'descriptor', name, parent: '@property', source: { path: 'src/engine/css/parser.ts', symbol: 'parsePropertyRule' } })),
  ...counterStyleDescriptors.map(name => ({ id: `descriptor:@counter-style/${name}`, category: 'descriptor', name, parent: '@counter-style', source: { path: 'src/engine/css/counter-styles.ts', symbol: 'parseCounterStyleRule' } })),
  ...pseudoClasses.map(name => ({ id: `pseudo-class:${name}`, category: 'pseudo-class', name, source: { path: 'src/engine/css/supports.ts', symbol: 'selectorPseudoClasses' } })),
  ...uniqueSorted([...pseudoElements, ...parsedPseudoElements]).map(name => ({ id: `pseudo-element:${name}`, category: 'pseudo-element', name, supportsRecognition: pseudoElements.includes(name), selectorParserName: parsedPseudoElements.includes(name), source: { paths: ['src/engine/css/supports.ts', 'src/engine/css/selector.ts'] } })),
  ...combinators.map(name => ({ id: `selector-combinator:${name}`, category: 'selector-combinator', name, source: { path: 'src/engine/css/selector.ts', symbol: 'Combinator' } })),
  ...wideKeywords.map(name => ({ id: `css-wide-keyword:${name}`, category: 'css-wide-keyword', name, source: { path: 'src/engine/css/cascade.ts', symbol: 'CSS_WIDE_KEYWORDS' } })),
  ...calcFunctions.map(name => ({ id: `value-function:math/${name}`, category: 'value-function', family: 'math', name, source: { path: 'src/engine/css/values.ts', symbol: 'parseCalcExpression' } })),
  ...lengthUnitTokens.map(name => ({ id: `unit:length/${name}`, category: 'unit', family: 'length-or-percentage', name, source: { path: 'src/engine/css/values.ts', symbol: 'parseLengthValueUncached' } })),
  { id: 'value-family:color', category: 'value-family', name: 'color', source: { path: 'src/engine/css/values.ts', symbol: 'parseColor' } },
  { id: 'value-family:image', category: 'value-family', name: 'image', source: { paths: ['src/engine/css/values.ts', 'src/engine/css/image-functions.ts', 'src/engine/css/image-set.ts'] } },
  { id: 'value-family:transform', category: 'value-family', name: 'transform', source: { path: 'src/engine/css/values.ts', symbol: 'parseTransform' } },
  { id: 'value-family:environment', category: 'value-family', name: 'environment-and-variable-substitution', source: { paths: ['src/engine/css/environment.ts', 'src/engine/css/cascade.ts'] } },
  { id: 'custom-property-namespace', category: 'dynamic-name-surface', name: 'custom properties (unbounded names; excluded from standard property counts)', source: { paths: ['src/engine/css/parser.ts', 'src/engine/css/cascade.ts', 'src/engine/scripting/web-idl.ts'] } },
  { id: 'api:CSS.registerProperty', category: 'api-surface', name: 'CSS.registerProperty', source: { paths: ['src/engine/scripting/web-idl.ts', 'src/engine/js/runtime.ts'] } },
  { id: 'api:CSSStyleDeclaration', category: 'api-surface', name: 'CSSStyleDeclaration', source: { paths: ['src/engine/scripting/web-idl.ts', 'src/engine/css/styledecl.ts'] } },
].sort((a, b) => a.category.localeCompare(b.category, 'en') || a.name.localeCompare(b.name, 'en'));

const inventory = {
  schemaVersion: 2,
  title: 'Aurora CSS source inventory',
  inventoryRevision: 'source-derived-v2',
  sourceDigest: sha256(sourceGroups.map(group => `${group.id}\0${group.fingerprint}`).join('\n')),
  sourceGroups: sourceGroups.map(({ id, fingerprint }) => ({ id, fingerprint })),
  extraction: 'Explicit source declarations and validated source-surface spec. Property names are taken from INITIAL_VALUES, SHORTHANDS, explicit aliases and additionalProperties. Non-property entries use named source sets/branches. No arbitrary project-wide string scan.',
  counts: {
    propertyRecords: propertyEntries.length,
    canonicalLonghands: ordinaryLonghands.length,
    draftProperties: draftPropertyInfo.size,
    shorthands: shorthandNames.length,
    aliases: aliases.length,
    additionalRecognitionKeys: extras.length,
    internalImplementationKeys: 0,
    distinctCanonicalLonghandAndShorthandNames: new Set([...ordinaryLonghands, ...shorthandNames]).size,
    nonPropertySurfaceRecords: surfaceEntries.length,
    totalRecords: propertyEntries.length + surfaceEntries.length,
  },
  categories: Object.fromEntries([...propertyEntries, ...surfaceEntries].reduce((map, entry) => map.set(entry.category, (map.get(entry.category) ?? 0) + 1), new Map()).entries()),
  limitations: [
    'column-height and column-wrap are draft properties in the pinned CSS Multi-column Layout Level 2 Editor’s Draft, not internal keys. column-wrap is a proposed draft property with open issue 11754.',
    'Recognition and initial-value presence do not prove semantic implementation. Consumer mapping by individual property remains incomplete.',
    'Shorthand target lists describe the CSS-wide reset target mapping or the explicit gap-rule expansion mapping. The all shorthand uses the recorded dynamic algorithm. Value-specific expansion behavior is not exhaustively modeled by this finite target list.',
    'Value-function records enumerate the math function dispatch and the length/percentage unit tokens from parseLengthValue. Other color, image, transform, environment and property-specific value branches are indexed as families, not exhaustively listed.',
    'Selector entries list CSS.supports pseudo-class/pseudo-element recognition and parser pseudo-elements. Full attribute-selector, namespace, nesting and selector-function argument grammar remains a distributed parser/matcher surface.',
    'The source-surface manifest fingerprints relevant modules. Layout, paint, SVG and dynamic consumers are inventoried by source paths, but no complete property-to-consumer call graph is claimed.',
    'The original 355/496 MDN comparison remains unauditable without its exact source snapshot and counting rules.',
    'Source-level exception: the CSS-wide reset map for the columns shorthand lists column-width and column-count, while CSS Multi-column Layout Level 2 defines column-height and column-wrap in the draft shorthand behavior. The dynamic value-specific expandShorthand branch has not been exhaustively reconciled against this draft. This is recorded for review, not classified as a measured behavior failure.',
    'The finite inventory does not yet enumerate every property-specific keyword/value branch, color function implementation branch, image function, transform function, nested selector function, or property-to-consumer edge. The source-surface manifest identifies and fingerprints those dispatch modules; these branches remain an explicit CSS-0C inventory closure item.',
  ],
  properties: propertyEntries,
  nonPropertySurfaces: surfaceEntries,
};

const sourceManifest = {
  schemaVersion: 1,
  sourceDigest: inventory.sourceDigest,
  groups: sourceGroups,
  coverageVerdict: 'partial: primary parse, selector, property, value and API entry points are identified; per-property consumer paths and some nested grammar branches remain unaudited',
};

function assertInventory(data) {
  const ids = [...data.properties.map(entry => `${entry.category}:${entry.name}`), ...data.nonPropertySurfaces.map(entry => entry.id)];
  if (!ids.length) throw new Error('Empty inventory');
  if (new Set(ids).size !== ids.length) throw new Error('Duplicate inventory identifiers');
  for (const entry of data.properties.filter(item => item.category === 'shorthand')) {
    if (entry.expansion.mode === 'fixed-target-list' && !entry.expansion.targets.length) throw new Error(`Empty shorthand targets: ${entry.name}`);
    if (!entry.expansion.mode) throw new Error(`Missing shorthand expansion mode: ${entry.name}`);
  }
  if (data.counts.propertyRecords !== data.properties.length) throw new Error('Property category total mismatch');
  if (data.counts.totalRecords !== ids.length) throw new Error('Overall inventory total mismatch');
}
assertInventory(inventory);

const surfaceRows = Object.entries(inventory.categories).sort((a, b) => a[0].localeCompare(b[0], 'en')).map(([category, count]) => `| ${category} | ${count} |`).join('\n');
const markdown = `# Aurora CSS source inventory and evidence architecture\n\n` +
`Inventory revision: \`${inventory.inventoryRevision}\`<br>\nSource-input digest: \`${inventory.sourceDigest}\`\n\n` +
`## Counting rules\n\n` +
`Property-name counts are separate from non-property surfaces. Canonical longhands come from \`INITIAL_VALUES\` after excluding all verified shorthand keys and the two draft properties. Shorthands come from \`SHORTHANDS\` plus keys generated by \`gapRuleShorthands\`. Aliases are the explicit \`gapPropertyAliases\` list. Extra recognition names from \`supports.ts\` are separate. Custom-property names are unbounded and represented once as a dynamic-name surface.\n\n` +
`\`column-height\` and \`column-wrap\` are classified as draft properties: both have definitions in CSS Multi-column Layout Level 2 at pinned CSSWG revision \`af9dbf9145b90082c69d4f2becfdd2a6dda8a59c\`; the draft marks an open issue for \`column-wrap\`. They are not counted as canonical longhands or internal keys. The source implementation keeps their present behavior; this inventory change does not alter it.\n\n` +
`## Totals\n\n| Category | Count |\n|---|---:|\n${surfaceRows}\n| **All records** | **${inventory.counts.totalRecords}** |\n\n` +
`Property totals: ${inventory.counts.canonicalLonghands} canonical longhands, ${inventory.counts.draftProperties} draft properties, ${inventory.counts.shorthands} shorthands, ${inventory.counts.aliases} aliases, ${inventory.counts.additionalRecognitionKeys} additional recognition keys; ${inventory.counts.distinctCanonicalLonghandAndShorthandNames} distinct canonical longhand/shorthand names. This total is not forced to match the preliminary count. The preliminary 302/73 classification is retained historically; the first extractor’s 297 included the two draft properties, while the corrected standard-canonical count is ${inventory.counts.canonicalLonghands}.\n\n` +
`## Provenance and coverage\n\n` +
`\`source-surface-manifest.json\` contains a sorted path list and SHA-256 per source file, plus per-group fingerprints. Parse/selector/property/value/API entry points are reviewed at their primary dispatch symbols. Layout, paint, SVG, animation and text consumer files are identified and fingerprinted, but a complete property-to-consumer call graph is not claimed. The remaining source-coverage exceptions are explicit in \`inventory.json\` and \`source-surface-spec.json\`.\n\n` +
`## Durable evidence\n\n` +
`\`evidence-cases.json\` is the persistent, hand-maintained case/assertion ledger. \`scripts/css-evidence.mjs\` validates its references and source fingerprints and derives \`fidelity-matrix.json\`. Regenerating the source inventory never writes the evidence ledger or matrix. When a dependency group or fixture fingerprint changes, affected evidence is retained as historical data but marked stale and excluded from current matrix qualification; unaffected groups remain current. Matrix aggregation is conservative: any current FAIL yields FAIL; current passing scoped subcases yield PARTIAL; QUALIFIED requires an explicit complete-dimension declaration; no evidence yields UNTESTED; NOT_APPLICABLE requires a reason.\n\n` +
`## Differential laboratory\n\n` +
`Run \`npm run css:differential\` after the production build and fixture server are running. \`lab-cases.json\` pins thirteen cases across five execution groups, including sizing declaration recovery, block, Flexbox, Grid, and multicolumn geometry. The runner uses the existing CDP helper, gives each case fresh Aurora and Chromium pages so guest state, styles, and custom-property registrations cannot leak between cases, and records typed expected/Aurora/Chromium values, browser and runtime identity, viewport/DPR, media preferences, resolved sans-serif font path and hash, fixture hashes, source-group fingerprints, and screenshots. It uses no remote fixture resources. The text/SVG record-only case captures results without asserting font-dependent numeric equality. Exact assertions retain zero tolerance. A completed mismatch is reported as a measured failure; browser or report failures are separate harness failures.\n\n` +
`\`tests/css-differential-schema.mjs\` injects missing measurement, mismatch, stale fixture, missing reference, and harness-failure inputs, and checks legitimate \`false\`, \`0\`, empty-string, \`null\`, and empty-array values. The lab report validator checks the case corpus and runner fingerprints, actual source-file contents, lockfile, fixture bytes, reference IDs, adaptation attribution, screenshot hashes, and required case selection.\n\n` +
`## Normative sources and WPT attribution\n\n` +
`Pinned source revisions and normative references are in \`normative-references.json\`. The previous Aurora fixtures remain scoped regression evidence; their prior passing runs are not promoted to broad conformance claims. Adapted WPT cases pinned to commit \`542a238f92a317d1c6bb0e4a172f8d75904b3435\` include initial-value checks from \`css/css-properties-values-api/register-property-syntax-parsing.html\`, invalid width declaration cases from \`css/css-sizing/parsing/width-invalid.html\`, registered length, percentage, and length-percentage computation cases from \`css/css-properties-values-api/registered-property-initial.html\`, and the CSS-1H background shorthand cases \`css/css-backgrounds/parsing/background-invalid.html\`, \`background-shorthand.html\`, \`background-shorthand-serialization.html\`, and \`css/cssom/style-background-shorthand-overwrite.html\`. These are Aurora guest-visible adaptations; WPT helper scripts and full upstream files are not imported or claimed as directly executed. Other listed WPT paths remain references only. Chromium is an oracle, not an automatic normative authority.\n\n` +
`The adapted case is based on Web Platform Tests contributors’ work and is subject to the WPT 3-Clause BSD License (license text at the pinned WPT revision’s \`LICENSE.md\`):\n\n` +
`> Copyright © web-platform-tests contributors. Redistribution and use in source and binary forms, with or without modification, are permitted provided that these conditions are met: (1) source redistributions retain the copyright notice, conditions, and disclaimer; (2) binary redistributions reproduce them in the documentation and/or other materials; and (3) neither the copyright holder’s name nor contributor names may be used to endorse or promote derived products without specific prior written permission. This software is provided by the copyright holders and contributors “AS IS,” with no express or implied warranties, including merchantability and fitness for a particular purpose. In no event are the copyright holder or contributors liable for direct, indirect, incidental, special, exemplary, or consequential damages, including procurement of substitute goods or services, loss of use, data, or profits, or business interruption, however caused and under any theory of liability, whether in contract, strict liability, or tort (including negligence or otherwise), arising in any way from use of this software, even if advised of the possibility of such damage.\n\n` +
`## CSS-0C scope and limits\n\n` +
`The bounded corpus records representative results, not exhaustive property qualification. The implementation still has source-coverage exceptions documented in the inventory: nested property/value and selector grammar branches are not exhaustively enumerated, and layout/paint/SVG consumer modules are not claimed as complete property-to-consumer call graphs. \`columns\` draft expansion behavior remains a CSS-1 investigation item. Actual discrepancy results and exact checkout identity are supplied by the CI artifact, not inferred from the existence of a case or a successful runner process alone.\n`;

const out = resolve(root, 'css-fidelity');
mkdirSync(out, { recursive: true });
const outputs = new Map([
  ['inventory.json', `${JSON.stringify(inventory, null, 2)}\n`],
  ['source-surface-manifest.json', `${JSON.stringify(sourceManifest, null, 2)}\n`],
  ['README.md', markdown],
]);
if (process.argv.includes('--check')) {
  for (const [name, expected] of outputs) {
    if (readFileSync(resolve(out, name), 'utf8') !== expected) throw new Error(`Generated source inventory is stale: css-fidelity/${name}`);
  }
} else {
  for (const [name, content] of outputs) writeFileSync(resolve(out, name), content);
}
console.log(JSON.stringify({ counts: inventory.counts, propertyCategories: Object.fromEntries(['canonical-longhand', 'draft-property', 'shorthand', 'alias', 'additional-recognition-key'].map(category => [category, propertyEntries.filter(entry => entry.category === category).length])), sourceGroups: sourceGroups.length, output: 'css-fidelity/' }, null, 2));
