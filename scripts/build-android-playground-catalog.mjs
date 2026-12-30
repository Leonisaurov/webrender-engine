import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

// The Pages branch carries the live catalog. Pin its exact revision so APKs
// are reproducible and do not rely on whichever commit happens to be latest.
export const SOURCE_COMMIT = 'd48641be98935725603a132e066e42366db29ed5';
const root = fileURLToPath(new URL('../', import.meta.url));
const maxSource = 100_000;
const canonical = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)Leonisaurov\/webrender-engine(?:\.git)?$/i;

function runGit(...args) {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
}
function ensureSource() {
  try {
    runGit('cat-file', '-e', SOURCE_COMMIT + '^{commit}');
  } catch {
    const origin = runGit('remote', 'get-url', 'origin').trim();
    if (!canonical.test(origin)) throw new Error('Catalog source unavailable; origin is not the Aurora repository');
    runGit('fetch', '--no-tags', '--depth=1', 'origin', SOURCE_COMMIT);
  }
  if (runGit('rev-parse', SOURCE_COMMIT + '^{commit}').trim() !== SOURCE_COMMIT) {
    throw new Error('Pages catalog revision is not the expected immutable commit');
  }
}

// Parse syntax rather than executing anything from the web preview. Accept
// only string/static object literals and the named game objects. No eval,
// VM evaluation, imports, function calls or dynamic property expressions.
function declaration(source, file, variable) {
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  if (parsed.parseDiagnostics.length) throw new Error('Cannot parse ' + file);
  const found = [];
  for (const stmt of parsed.statements) {
    if (!ts.isVariableStatement(stmt)) continue;
    for (const decl of stmt.declarationList.declarations) {
      if (ts.isIdentifier(decl.name) && decl.name.text === variable) found.push(decl.initializer);
    }
  }
  if (found.length !== 1 || !found[0]) throw new Error('Expected one static declaration ' + variable + ' in ' + file);
  return found[0];
}
function literal(node, shorthand = Object.create(null)) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (!ts.isObjectLiteralExpression(node)) throw new Error('Nonliteral catalog expression: ' + node.getText().slice(0, 120));
  const value = Object.create(null);
  for (const prop of node.properties) {
    let key, next;
    if (ts.isShorthandPropertyAssignment(prop) && !prop.objectAssignmentInitializer &&
        Object.hasOwn(shorthand, prop.name.text)) {
      key = prop.name.text;
      next = shorthand[key];
    } else if (ts.isPropertyAssignment(prop) &&
               (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))) {
      key = prop.name.text;
      next = literal(prop.initializer);
    } else {
      throw new Error('Unsupported nonliteral catalog property');
    }
    if (Object.hasOwn(value, key)) throw new Error('Duplicate catalog property: ' + key);
    value[key] = next;
  }
  return value;
}

export function buildCatalog(read, listPaths, sourceCommit = SOURCE_COMMIT) {
  const games = Object.create(null);
  for (const [name, file] of [
    ['clavopolis', 'scripts/pages-clavopolis.js'],
    ['pollito', 'scripts/pages-pollito.js'],
    ['buscaminas', 'scripts/pages-buscaminas.js'],
    ['sunnyCluck', 'scripts/pages-sunny-cluck.js'],
  ]) {
    games[name] = literal(declaration(read(file), file, name));
  }
  const source = 'scripts/pages-playground.js';
  const examplesById = literal(declaration(read(source), source, 'examples'), games);
  const controls = read('scripts/pages-playground-controls.html');
  const select = controls.match(/<select\b[^>]*\bid="play-example"[^>]*>([\s\S]*?)<\/select>/i);
  if (!select) throw new Error('Missing Pages example selector');
  const labels = [...select[1].matchAll(/<option\s+value="([A-Za-z][A-Za-z0-9_-]*)">([^<]*)<\/option>/g)];
  const seen = new Set();
  const examples = labels.map(([, id, label]) => {
    if (seen.has(id) || !Object.hasOwn(examplesById, id)) throw new Error('Unknown/duplicate catalog example ' + id);
    seen.add(id);
    const item = examplesById[id];
    const sourceKeys = Object.keys(item).sort().join(',');
    if (sourceKeys !== 'css,html,lua' || ['html','css','lua'].some(k => typeof item[k] !== 'string' || item[k].length > maxSource) ||
        item.html.length + item.css.length + item.lua.length > 250_000) throw new Error('Invalid example code ' + id);
    if (!label.trim()) throw new Error('Missing example label ' + id);
    return { id, label, html: item.html, css: item.css, lua: item.lua };
  });
  if (seen.size !== Object.keys(examplesById).length || examples.length < 7) throw new Error('Incomplete catalog');

  const comparison = 'scripts/build-pages-preview.mjs';
  const demoNames = literal(declaration(read(comparison), comparison, 'labels'));
  const available = listPaths()
    .filter(path => /^public\/target(?:-sites)?\/[A-Za-z0-9._/-]+\.html?$/i.test(path) && !path.includes('..'))
    .map(path => path.slice('public/'.length))
    .sort();
  const category = path => path.startsWith('target-sites/') ? 4 :
    path.startsWith('target/media-test/') ? 3 : path.startsWith('target/graphics-') ? 2 :
    path.startsWith('target/lua-') ? 1 : 0;
  const demos = available.sort((a, b) => category(a) - category(b))
    .map(path => ({ path, label: demoNames[path] || path }));
  if (demos.length === 0 || !demos.some(d => d.path === 'target/index.html')) throw new Error('Missing comparison corpus');
  if (!/^[0-9a-f]{40}$/.test(sourceCommit)) throw new Error('Invalid catalog provenance');
  return { schema: 1, sourceCommit, examples, demos };
}

export function pinnedCatalog() {
  ensureSource();
  return buildCatalog(
    path => runGit('show', SOURCE_COMMIT + ':' + path),
    () => runGit('ls-tree', '-r', '--name-only', SOURCE_COMMIT, '--', 'public/target', 'public/target-sites').trim().split('\n')
  );
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (process.argv.length !== 3) throw new Error('Usage: node scripts/build-android-playground-catalog.mjs OUTPUT.json');
  const output = resolve(process.argv[2]);
  const catalog = pinnedCatalog();
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, JSON.stringify(catalog));
  console.log('AURORA_ANDROID_CATALOG_OK source=' + catalog.sourceCommit + ' examples=' + catalog.examples.length + ' demos=' + catalog.demos.length);
}
