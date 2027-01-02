import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { getQuickJS } from 'quickjs-emscripten';

const bundled = await build({
  stdin: {
    contents: `export { Document } from './src/engine/dom/nodes.ts'; export { dispatchDomTokenList, DOM_TOKEN_LIST_GUEST_FACADE_SOURCE } from './src/engine/js/shared/dom-token-list.ts';`,
    resolveDir: process.cwd(), sourcefile: 'js1d-dom-token-list-entry.ts',
  },
  bundle: true, platform: 'node', format: 'esm', target: 'es2020', write: false,
  logLevel: 'silent',
});
const mod = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].contents).toString('base64')}`);
const { Document, dispatchDomTokenList, DOM_TOKEN_LIST_GUEST_FACADE_SOURCE } = mod;
const documentA = new Document();
const documentB = new Document();
const elementA = documentA.createElement('div');
const elementB = documentB.createElement('div');
elementA.classList.value = 'seed';

const quickjs = await getQuickJS();
const vm = quickjs.newContext();
const encode = (value) => JSON.stringify(value);
let assertions = 0;
function expect(actual, expected, label) { assert.deepEqual(actual, expected, label); assertions++; }
try {
  const source = `${DOM_TOKEN_LIST_GUEST_FACADE_SOURCE}\n` +
    `globalThis.list = createAuroraDomTokenList({}, {` +
    `get: key => hostGet(key), set: value => hostSet(value), call: (method, args) => hostCall(method, args)` +
    `}, { iterableHelpers: true, reflectTarget: false });`;
  const hostGet = vm.newFunction('hostGet', (key) => {
    const name = vm.getString(key);
    return name === 'value' ? vm.newString(dispatchDomTokenList(elementA, { kind: 'get', key: 'value' }))
      : vm.newNumber(dispatchDomTokenList(elementA, { kind: 'get', key: 'length' }));
  });
  vm.setProp(vm.global, 'hostGet', hostGet); hostGet.dispose();
  const hostSet = vm.newFunction('hostSet', (value) => {
    dispatchDomTokenList(elementA, { kind: 'set', key: 'value', value: vm.getString(value) }); return vm.undefined;
  });
  vm.setProp(vm.global, 'hostSet', hostSet); hostSet.dispose();
  const hostCall = vm.newFunction('hostCall', (method, args) => {
    const name = vm.getString(method), list = vm.dump(args).map((x) => x);
    const value = dispatchDomTokenList(elementA, { kind: 'call', method: name, args: list });
    if (value === undefined) return vm.undefined;
    if (value === null) return vm.null;
    if (typeof value === 'boolean') return value ? vm.true : vm.false;
    if (typeof value === 'number') return vm.newNumber(value);
    return vm.newString(String(value));
  });
  vm.setProp(vm.global, 'hostCall', hostCall); hostCall.dispose();
  const setup = vm.evalCode(source, 'js1d-shared-dom-token-list.js');
  setup.value.dispose();
  const result = vm.evalCode(`(() => { const a=list, same=a===list; a.add('alpha','beta'); const indexed=a[1], absentIndex=a[3]===undefined, absentItem=a.item(3)===null, entries=[...a.entries()]; const walked=[]; a.forEach((v,i,owner)=>walked.push([v,i,owner===a])); const before=a.value; const replaced=a.replace('beta','gamma'); const toggled=a.toggle('alpha',false); return JSON.stringify({same,indexed,absentIndex,absentItem,entries,walked,before,replaced,toggled,after:a.value,has0:0 in a,has2:2 in a,tag:Object.prototype.toString.call(a)}); })()`, 'js1d-vectors.js');
  const actual = JSON.parse(vm.getString(result.value));
  result.value.dispose();
  expect(actual.same, true, 'repeated access retains facade identity within the guest');
  expect(actual.indexed, 'alpha', 'indexed property reaches the shared dispatcher');
  expect([actual.absentIndex, actual.absentItem], [true, true], 'indexed miss is undefined while item miss is null');
  expect(actual.entries, [[0, 'seed'], [1, 'alpha'], [2, 'beta']], 'entries are live and ordered');
  expect(actual.walked.map((x) => x.slice(0, 2)), [['seed', 0], ['alpha', 1], ['beta', 2]], 'forEach visits each token');
  expect(actual.walked.every((x) => x[2]), true, 'forEach supplies the canonical facade');
  expect(actual.before, 'seed alpha beta', 'mutations are reflected by the DOM core');
  expect(actual.replaced && !actual.toggled, true, 'replace and forced toggle outcomes are preserved');
  expect(actual.after, 'seed gamma', 'remove through forced toggle synchronizes the class attribute');
  expect([actual.has0, actual.has2, actual.tag], [true, false, '[object DOMTokenList]'], 'indexed and tag exposure are stable');
  expect(elementA.getAttribute('class'), 'seed gamma', 'class attribute is authoritative');
  expect(dispatchDomTokenList(elementA, { kind: 'call', method: 'toggle', args: ['unforced'] }), true,
    'toggle without a force argument adds a missing token');
  expect(dispatchDomTokenList(elementA, { kind: 'call', method: 'toggle', args: ['undefined-force', undefined] }), true,
    'an undefined optional force is treated as omitted');
  expect(dispatchDomTokenList(elementA, { kind: 'call', method: 'toggle', args: ['unforced', undefined] }), false,
    'toggle with undefined optional force removes a present token');
  expect(dispatchDomTokenList(elementB, { kind: 'get', key: 'value' }), '', 'independent documents remain isolated');
  dispatchDomTokenList(elementA, { kind: 'set', key: 'value', value: 'atomic' });
  expect(elementA.classList.value, 'atomic', 'value assignment and direct DOM access agree');
  console.log(`JS1D_DOM_TOKEN_LIST_OK assertions=${assertions} runtime=quickjs-emscripten-test-harness`);
} finally {
  vm.dispose();
  await quickjs.dispose?.();
}
