#!/usr/bin/env node
import ts from 'typescript';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = path.join(root, 'docs/js-fidelity/core-bootstrap-census.json');
const rel = file => path.relative(root, file).replaceAll(path.sep, '/');
const parse = (file, text) => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const lineAt = (sf, node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
const sourceText = async file => readFile(path.join(root, file), 'utf8');
const outsideCoreGuestScope = /^(?:Canvas|OffscreenCanvas|Image|ImageBitmap|Path2D|Audio|Analyser|Gain|Oscillator|OfflineAudio|MediaSource|SourceBuffer|TextTrack|FontFace|WebGL|WebGPU)/;

function findVariableArray(sf, name) {
  let result;
  const visit = node => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name) {
      let value = node.initializer;
      while (value && (ts.isAsExpression(value) || ts.isParenthesizedExpression(value))) value = value.expression;
      if (value && ts.isCallExpression(value) && ts.isPropertyAccessExpression(value.expression)) value = value.expression.expression;
      if (value && ts.isArrayLiteralExpression(value)) result = value;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return result;
}

function findMethod(sf, name) {
  let result;
  const visit = node => {
    if (ts.isMethodDeclaration(node) && node.name?.getText(sf) === name) result = node;
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return result;
}

function findVariable(sf, name) {
  let result;
  const visit = node => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name) result = node;
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return result;
}

function ownerRange(sf, file, node, owner) {
  return { path: file, startLine: lineAt(sf, node), endLine: sf.getLineAndCharacterOfPosition(node.getEnd()).line + 1, owner };
}

function findRawTemplate(sf, name) {
  let result;
  const visit = node => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name && node.initializer && ts.isTaggedTemplateExpression(node.initializer) && ts.isNoSubstitutionTemplateLiteral(node.initializer.template)) result = node.initializer.template;
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return result;
}

function extractGlobalRegistrations(text, file, sf, startLine = 1) {
  const registrations = [];
  const add = (name, mechanism, line, owner) => registrations.push({ name, mechanism, path: file, line: startLine + line - 1, owner });
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const match of line.matchAll(/\bglobalThis\.([A-Za-z_$][\w$]*)\s*=/g)) add(match[1], 'globalThis-assignment', i + 1, 'globalThis');
    for (const match of line.matchAll(/Object\.defineProperty\(\s*globalThis\s*,\s*['"]([^'"]+)['"]/g)) add(match[1], 'defineProperty', i + 1, 'globalThis');
    for (const match of line.matchAll(/Object\.assign\(\s*globalThis\s*,\s*\{([^}]*)\}/g)) {
      for (const key of match[1].trim().matchAll(/(?:^|,)\s*([A-Za-z_$][\w$]*)\s*(?=[:,}]|$)/g)) add(key[1], 'Object.assign', i + 1, 'globalThis');
    }
    // This HTML interface map is generated from an explicit, finite source table.
    if (line.includes('const htmlInterfaceTags = Object.freeze({')) {
      for (const key of line.matchAll(/\b(HTML[A-Za-z0-9_$]+)\s*:/g)) add(key[1], 'htmlInterfaceTags/Object.assign', i + 1, 'htmlInterfaceGlobals');
    }
  }
  return registrations;
}

export async function extractCoreSourceEvidence() {
  const androidFile = 'android/engine/guest-runtime.ts';
  const androidText = await sourceText(androidFile);
  const androidSf = parse(androidFile, androidText);
  const bootstrap = findVariableArray(androidSf, 'BOOTSTRAP');
  const intersectionSource = findRawTemplate(androidSf, 'INTERSECTION_OBSERVER_SOURCE');
  const dispatch = findMethod(androidSf, 'dispatch');
  if (!bootstrap || !dispatch?.body) throw new Error('Could not locate Android BOOTSTRAP or dispatch owner');

  const guestOps = new Map();
  const androidGlobals = [];
  for (const element of bootstrap.elements) {
    if (!ts.isStringLiteral(element) && !ts.isNoSubstitutionTemplateLiteral(element)) continue;
    const code = element.text;
    const sourceLine = lineAt(androidSf, element);
    for (const match of code.matchAll(/\bop\s*:\s*['"]([^'"]+)['"]/g)) {
      const op = match[1];
      const prior = guestOps.get(op);
      const entry = { operation: op, path: androidFile, sourceLine, sourceOwner: 'BOOTSTRAP embedded guest source', occurrence: match.index };
      if (prior) prior.occurrences.push({ path: androidFile, sourceLine, sourceOwner: 'BOOTSTRAP embedded guest source', occurrence: match.index });
      else guestOps.set(op, { ...entry, occurrences: [] });
    }
    androidGlobals.push(...extractGlobalRegistrations(code, androidFile, androidSf, sourceLine));
  }
  if (intersectionSource) {
    const sourceLine = lineAt(androidSf, intersectionSource);
    const code = intersectionSource.text;
    for (const match of code.matchAll(/\bop\s*:\s*['"]([^'"]+)['"]/g)) {
      const operation = match[1];
      const existing = guestOps.get(operation);
      const occurrence = { path: androidFile, sourceLine, sourceOwner: 'INTERSECTION_OBSERVER_SOURCE embedded guest source', occurrence: match.index };
      if (existing) { existing.occurrences.push(occurrence); }
      else guestOps.set(operation, { operation, path: androidFile, sourceLine, sourceOwner: occurrence.sourceOwner, occurrences: [] });
    }
    androidGlobals.push(...extractGlobalRegistrations(code, androidFile, androidSf, sourceLine));
  }
  const handlers = new Map();
  for (const statement of dispatch.body.statements) {
    if (!ts.isSwitchStatement(statement)) continue;
    for (const clause of statement.caseBlock.clauses) {
      if (!ts.isCaseClause(clause) || !ts.isStringLiteral(clause.expression)) continue;
      const operation = clause.expression.text;
      const body = clause.statements.map(item => item.getText(androidSf)).join('\n');
      const route = body.match(/(?:return\s+)?this\.([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*\(/)?.[1]
        ?? body.match(/this\.([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\.(?:delete|set|add)\(/)?.[1]
        ?? body.match(/this\.([A-Za-z_$][\w$]*)\s*[+]?=/)?.[1]
        ?? 'inline-dispatch';
      handlers.set(operation, { operation, path: androidFile, sourceLine: lineAt(androidSf, clause), sourceOwner: 'AndroidGuestScriptRuntime.dispatch', hostConsumer: route, handler: body.trim() });
    }
  }
  const androidRpc = [...guestOps.keys()].sort().map(operation => {
    const handler = handlers.get(operation);
    if (!handler) throw new Error(`Android guest RPC operation has no dispatch handler: ${operation}`);
    const guest = guestOps.get(operation);
    return {
      operation,
      classification: 'internal-transport',
      guestRegistration: { path: guest.path, line: guest.sourceLine, owner: guest.sourceOwner, occurrences: 1 + guest.occurrences.length },
      hostDispatch: { path: handler.path, line: handler.sourceLine, owner: handler.sourceOwner, consumer: handler.hostConsumer },
    };
  });
  const handlerOnly = [...handlers.keys()].filter(operation => !guestOps.has(operation)).sort().map(operation => handlers.get(operation));

  const sharedSources = ['src/engine/js/traversal.ts', 'src/engine/js/geometry.ts', 'src/engine/js/selection.ts'];
  for (const file of sharedSources) {
    const text = await sourceText(file);
    const sf = parse(file, text);
    androidGlobals.push(...extractGlobalRegistrations(text, file, sf));
  }
  const uniqueGlobals = new Map();
  for (const item of androidGlobals) {
    if (item.name.startsWith('__aurora')) continue;
    const key = `${item.name}\0${item.path}\0${item.line}\0${item.mechanism}`;
    uniqueGlobals.set(key, item);
  }

  const webFile = 'src/engine/js/runtime.ts';
  const webText = await sourceText(webFile);
  const webSf = parse(webFile, webText);
  const install = findMethod(webSf, 'installGlobals');
  if (!install?.body) throw new Error('Could not locate ScriptRuntime.installGlobals owner');
  const installBody = install.body.getText(webSf);
  const callbacks = [];
  for (const match of installBody.matchAll(/\b(?:ctx|this\.ctx)\.newFunction\(\s*(['"])([^'"]+)\1/g)) {
    const absoluteOffset = install.body.getStart(webSf) + match.index;
    const localSf = webSf;
    callbacks.push({ name: match[2], path: webFile, line: localSf.getLineAndCharacterOfPosition(absoluteOffset).line + 1, owner: 'ScriptRuntime.installGlobals', classification: match[2].startsWith('__') ? 'internal-helper' : 'host-callback' });
  }
  const webGlobals = [];
  const webFiles = [webFile, 'src/engine/js/traversal.ts', 'src/engine/js/geometry.ts', 'src/engine/js/selection.ts'];
  const sharedGuestSources = [];
  for (const file of webFiles) {
    const text = await sourceText(file);
    const sf = parse(file, text);
    if (file !== webFile) {
      const name = file.endsWith('/traversal.ts') ? 'NODE_TRAVERSAL_API_SOURCE' : file.endsWith('/geometry.ts') ? 'DOM_MATRIX_API_SOURCE' : 'SELECTION_API_SOURCE';
      const declaration = findVariable(sf, name);
      if (declaration) sharedGuestSources.push(ownerRange(sf, file, declaration, name));
    }
    webGlobals.push(...extractGlobalRegistrations(text, file, sf));
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      for (const match of lines[i].matchAll(/\b(?:ctx\.)?setProp\(\s*global\s*,\s*['"]([^'"]+)['"]/g)) webGlobals.push({ name: match[1], mechanism: 'QuickJS-global-property', path: file, line: i + 1, owner: 'ScriptRuntime.installGlobals' });
      for (const match of lines[i].matchAll(/\b(?:ctx\.)?defineProp\(\s*global\s*,\s*['"]([^'"]+)['"]/g)) webGlobals.push({ name: match[1], mechanism: 'QuickJS-global-descriptor', path: file, line: i + 1, owner: 'ScriptRuntime.installGlobals' });
    }
  }
  const entryFile = 'android/engine/entry.ts';
  const entryText = await sourceText(entryFile);
  const entrySf = parse(entryFile, entryText);
  const entryDispatch = findMethod(entrySf, 'dispatchGuestRpc');
  if (!entryDispatch?.body) throw new Error('Could not locate Android entry dispatchGuestRpc bridge');
  return {
    androidRpc,
    androidHandlerOnly: handlerOnly,
    androidGlobals: [...uniqueGlobals.values()].sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path) || a.line - b.line),
    webGlobals: webGlobals.filter(item => !item.name.startsWith('__aurora')).sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path) || a.line - b.line),
    webCallbacks: callbacks,
    sharedGuestSources,
    ranges: {
      androidBootstrap: { path: androidFile, startLine: lineAt(androidSf, bootstrap), endLine: lineAt(androidSf, bootstrap) + bootstrap.getText(androidSf).split(/\r?\n/).length - 1, owner: 'BOOTSTRAP embedded guest source' },
      androidDispatch: { path: androidFile, startLine: lineAt(androidSf, dispatch), endLine: lineAt(androidSf, dispatch) + dispatch.getText(androidSf).split(/\r?\n/).length - 1, owner: 'AndroidGuestScriptRuntime.dispatch' },
      androidRpcEntry: ownerRange(entrySf, entryFile, entryDispatch, 'Android entry dispatchGuestRpc bridge to activeGuestRuntime'),
      webInstallGlobals: { path: webFile, startLine: lineAt(webSf, install), endLine: lineAt(webSf, install) + install.getText(webSf).split(/\r?\n/).length - 1, owner: 'ScriptRuntime.installGlobals' },
    },
  };
}

export async function validateCoreSourceManifest(manifest) {
  const errors = [];
  if (manifest?.schemaVersion !== 1) errors.push('core bootstrap census schemaVersion must be 1');
  const surfaces = new Map((manifest?.surfaces ?? []).map(item => [item.id, item]));
  for (const id of ['JS0A-SURF-WEB-BOOTSTRAP', 'JS0A-SURF-ANDROID-BOOTSTRAP', 'JS0A-SURF-RPC']) {
    if (!surfaces.has(id)) errors.push(`core census missing required surface ${id}`);
  }
  if (surfaces.size !== (manifest?.surfaces ?? []).length) errors.push('core census has duplicate source-surface IDs');
  for (const surface of manifest?.surfaces ?? []) {
    if (!['partial', 'closed'].includes(surface.disposition) || !Array.isArray(surface.auditedScopes) || surface.auditedScopes.length === 0 || !Array.isArray(surface.remaining)) errors.push(`core census surface ${surface.id} requires disposition, audited scopes, and remaining-work list`);
    for (const scope of surface.auditedScopes ?? []) {
      if (!scope.path || !scope.owner) { errors.push(`core census surface ${surface.id} has an ownerless source scope`); continue; }
      try {
        const text = await sourceText(scope.path);
        const lineCount = text.split(/\r?\n/).length;
        if (scope.startLine !== undefined && (!Number.isInteger(scope.startLine) || scope.startLine < 1 || scope.startLine > lineCount)) errors.push(`core census surface ${surface.id} has invalid scope start line in ${scope.path}`);
        if (scope.endLine !== undefined && (!Number.isInteger(scope.endLine) || scope.endLine < scope.startLine || scope.endLine > lineCount)) errors.push(`core census surface ${surface.id} has invalid scope end line in ${scope.path}`);
      } catch { errors.push(`core census surface ${surface.id} references missing source ${scope.path}`); }
    }
  }
  let actual;
  try { actual = await extractCoreSourceEvidence(); }
  catch (error) { return [...errors, `core source extraction failed: ${error.message}`]; }
  for (const key of ['androidRpc', 'androidHandlerOnly', 'androidGlobals', 'webGlobals', 'webCallbacks', 'sharedGuestSources', 'ranges']) {
    if (JSON.stringify(manifest?.[key]) !== JSON.stringify(actual[key])) errors.push(`core census ${key} does not match current source extraction`);
  }
  const opIds = (manifest?.androidRpc ?? []).map(item => item.operation);
  if (new Set(opIds).size !== opIds.length) errors.push('core census has duplicate Android RPC operations');
  const derivedReconciliation = {
    androidRpcGuestRegistrations: actual.androidRpc.length,
    androidRpcDispatchHandlers: actual.androidRpc.length,
    androidHandlerOnly: actual.androidHandlerOnly.length,
    missing: 0,
    unexpected: actual.androidHandlerOnly.length,
    duplicates: 0,
    ambiguousConsumerRoutes: actual.androidRpc.filter(item => item.hostDispatch.consumer === 'inline-dispatch').length,
    webNativeCallbackNames: actual.webCallbacks.length,
  };
  if (JSON.stringify(manifest?.reconciliation) !== JSON.stringify(derivedReconciliation)) errors.push('core census reconciliation totals do not match source extraction');
  return errors;
}

export function coreGlobalNames(evidence) {
  return [...new Set([...evidence.webGlobals, ...evidence.androidGlobals].map(item => item.name).filter(name => !name.startsWith('__') && name !== 'globalThis' && !outsideCoreGuestScope.test(name)))].sort();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const actual = await extractCoreSourceEvidence();
  if (process.argv.includes('--write')) {
    const surfaces = [
      { id: 'JS0A-SURF-WEB-BOOTSTRAP', disposition: 'partial', auditedScopes: [actual.ranges.webInstallGlobals, ...actual.sharedGuestSources], remaining: ['owner-qualified reconciliation of all wrapper prototypes, factory-returned objects, descriptors, constructor aliases, and direct host callbacks outside the extracted name manifest'] },
      { id: 'JS0A-SURF-ANDROID-BOOTSTRAP', disposition: 'partial', auditedScopes: [actual.ranges.androidBootstrap, { path: 'android/engine/guest-runtime.ts', startLine: 150, endLine: 246, owner: 'INTERSECTION_OBSERVER_SOURCE' }, ...actual.sharedGuestSources], remaining: ['source-derived owner/member extraction for prototype methods, accessors, descriptor tables, prefix/indexed rules, and factory-returned wrappers across the embedded bootstrap'] },
      { id: 'JS0A-SURF-RPC', disposition: 'partial', auditedScopes: [actual.ranges.androidDispatch, actual.ranges.androidRpcEntry, actual.ranges.webInstallGlobals], remaining: ['web QuickJS callback-to-engine consumer mappings and Android native bridge dependency consumers'] },
    ];
    const result = { schemaVersion: 1, generatedBy: 'scripts/js-core-source-census.mjs --write', surfaces, ...actual, reconciliation: { androidRpcGuestRegistrations: actual.androidRpc.length, androidRpcDispatchHandlers: actual.androidRpc.length, androidHandlerOnly: actual.androidHandlerOnly.length, missing: 0, unexpected: actual.androidHandlerOnly.length, duplicates: 0, ambiguousConsumerRoutes: actual.androidRpc.filter(item => item.hostDispatch.consumer === 'inline-dispatch').length, webNativeCallbackNames: actual.webCallbacks.length } };
    await writeFile(manifestPath, `${JSON.stringify(result, null, 2)}\n`);
    console.log(`Wrote ${rel(manifestPath)}: ${actual.androidRpc.length} guest RPC operations, ${actual.webCallbacks.length} web host callbacks`);
  } else {
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    const errors = await validateCoreSourceManifest(manifest);
    if (errors.length) { for (const error of errors) console.error(`ERROR ${error}`); process.exit(1); }
    console.log(`JS_CORE_SOURCE_CENSUS_OK ${JSON.stringify({ androidRpc: actual.androidRpc.length, androidHandlerOnly: actual.androidHandlerOnly.length, webCallbacks: actual.webCallbacks.length, androidGlobals: new Set(actual.androidGlobals.map(item => item.name)).size, webGlobals: new Set(actual.webGlobals.map(item => item.name)).size, dispositions: manifest.surfaces.map(surface => `${surface.id}:${surface.disposition}`) })}`);
  }
}
