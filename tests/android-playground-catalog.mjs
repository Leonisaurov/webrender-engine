import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { SOURCE_COMMIT, buildCatalog, pinnedCatalog } from '../scripts/build-android-playground-catalog.mjs';

test('Android catalog is generated from the current pinned Pages examples', () => {
  const catalog = pinnedCatalog();
  assert.equal(catalog.sourceCommit, SOURCE_COMMIT);
  assert.equal(catalog.schema, 1);
  assert.deepEqual(catalog.examples.map(e => e.id),
    ['runes', 'counter', 'grid', 'clavopolis', 'pollito', 'sunnyCluck', 'buscaminas']);
  for (const [name, path] of [
    ['clavopolis', 'scripts/pages-clavopolis.js'],
    ['pollito', 'scripts/pages-pollito.js'],
    ['buscaminas', 'scripts/pages-buscaminas.js'],
  ]) {
    const raw = execFileSync('git', ['show', SOURCE_COMMIT + ':' + path], {encoding:'utf8'});
    const original = JSON.parse(raw.slice(raw.indexOf(' = ') + 3).trim().replace(/;$/, ''));
    const example = catalog.examples.find(e => e.id === name);
    assert.deepEqual({html:example.html,css:example.css,lua:example.lua}, original);
  }
  const sunny = catalog.examples.find(e => e.id === 'sunnyCluck');
  assert.match(sunny.lua, /Sunny Cluck initialized in Lua/);
  assert.match(sunny.html, /id="btn-restart"/);
  assert.equal(catalog.demos.length, 22);
  assert(catalog.demos.some(d => d.path === 'target/index.html'));
  assert(catalog.demos.some(d => d.path === 'target-sites/wiki.html'));
});

test('Catalog extraction rejects executable or unknown data expressions', () => {
  const read = p => execFileSync('git', ['show', SOURCE_COMMIT + ':' + p], {encoding:'utf8'});
  const list = () => ['public/target/index.html'];
  assert.throws(() => buildCatalog(p => p === 'scripts/pages-clavopolis.js'
    ? 'export const clavopolis = {html: (() => "evil")(), css: "", lua: ""};'
    : read(p), list), /Nonliteral catalog expression/);
  assert.throws(() => buildCatalog(p => p === 'scripts/pages-playground.js'
    ? read(p).replace('clavopolis,\n', 'unknownGame,\n') : read(p), list), /Unsupported nonliteral/);
});
