import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { reconcileGeneratedMembers, validateInventory } from '../scripts/validate-js-fidelity-inventory.mjs';
import { extractCoreSourceEvidence, validateCoreSourceManifest } from '../scripts/js-core-source-census.mjs';
import { readFile as readCoreManifest } from 'node:fs/promises';

const baseline = JSON.parse(await readFile(new URL('../docs/js-fidelity/inventory.json', import.meta.url), 'utf8'));
const copy = () => structuredClone(baseline);
const rejects = async (mutate, expected) => {
  const inventory = copy(); mutate(inventory);
  const errors = await validateInventory(inventory);
  assert.ok(errors.some(error => error.includes(expected)), `expected ${expected}; got ${errors.join(' | ')}`);
};

test('real inventory validates and derives reproducible totals', async () => {
  const { errors, counts } = await validateInventory(baseline, { returnCounts: true });
  assert.deepEqual(errors, []);
  assert.equal(counts.members, baseline.members.length);
  assert.equal(counts.families, 7);
});

test('rejects duplicate capability IDs', async () => rejects(x => { x.members[1].id = x.members[0].id; }, 'duplicate capability id'));
test('rejects missing source files', async () => rejects(x => { x.members[0].web.source[0].path = 'src/missing-inventory-source.ts'; }, 'missing source path'));
test('rejects nonexistent test references', async () => rejects(x => { x.members[0].web.tests = [{ path: 'tests/not-a-real-test.mjs', line: 1, coverage: 'direct-assertion', assertion: 'invented' }]; }, 'missing test path'));
test('rejects invalid status values', async () => rejects(x => { x.members[0].web.implementation = 'verified-ish'; }, 'invalid/missing implementation status'));
test('rejects missing required fields', async () => rejects(x => { delete x.members[0].normative; }, 'missing required field normative'));
test('rejects unsupported verification claims without execution evidence', async () => rejects(x => { x.members[0].web.verification = 'dynamically-verified'; x.members[0].web.tests = [{ path: 'tests/features.mjs', line: 1, coverage: 'direct-assertion', assertion: 'source exists' }]; }, 'dynamically-verified requires execution evidenceId'));
test('rejects XMLHttpRequest.open provenance at the unrelated dialog open attribute', async () => rejects(x => { const m=x.members.find(m=>m.id==='network.xmlhttprequest.open'); const r=m.web.source[0]; r.line=802; r.binding.range=[802,802]; }, 'owner-qualified binding key XMLHttpRequest.open not found'));
test('rejects XMLHttpRequest.send provenance at navigator.sendBeacon on web and Android', async () => rejects(x => { const m=x.members.find(m=>m.id==='network.xmlhttprequest.send'); m.web.source[0].line=1872; m.web.source[0].binding.range=[1872,1872]; m.android.source[0].line=725; m.android.source[0].binding.range=[725,725]; }, 'owner-qualified binding key XMLHttpRequest.send not found'));
test('rejects XMLHttpRequest.open wrong line even when the original owner range is retained', async () => rejects(x => { x.members.find(m=>m.id==='network.xmlhttprequest.open').web.source[0].line=802; }, 'source line 802 is outside owner-qualified binding range'));
test('rejects XMLHttpRequest.send wrong lines even when original web and Android ranges are retained', async () => rejects(x => { const m=x.members.find(m=>m.id==='network.xmlhttprequest.send'); m.web.source[0].line=1872; m.android.source[0].line=725; }, 'source line 1872 is outside owner-qualified binding range'));
test('rejects missing required source-surface coverage', async () => rejects(x => { x.sourceSurfaces=x.sourceSurfaces.filter(s=>s.id!=='JS0A-SURF-RPC'); }, 'missing required source surface JS0A-SURF-RPC'));
test('rejects generated registry members not represented in inventory', async () => rejects(x => { const m=x.members.find(m=>m.interface==='CanvasRenderingContext2D'&&m.member==='save'&&m.web.implementation==='implemented'); m.web.implementation='absent'; m.web.source=[]; m.web.verification='not-executed'; m.web.limitations=['negative validator fixture']; }, 'unexpected source members: save'));
test('generated-table reconciliation reports missing, unexpected, and duplicate names independently', () => {
  assert.deepEqual(reconcileGeneratedMembers(['known','known','source-only'], ['known','inventory-only']), {
    duplicates:['known'], missing:['inventory-only'], unexpected:['source-only'],
  });
});
test('rejects inconsistent summary totals', async () => rejects(x => { x.summary.counts.members++; }, 'inconsistent totals: summary.counts.members'));
test('reconciles Android guest RPC registrations to dispatch consumers', async () => {
  const manifest=JSON.parse(await readCoreManifest(new URL('../docs/js-fidelity/core-bootstrap-census.json',import.meta.url),'utf8'));
  const errors=await validateCoreSourceManifest(manifest);
  assert.deepEqual(errors,[]);
  const evidence=await extractCoreSourceEvidence();
  assert.equal(evidence.androidRpc.length,119);
  assert.equal(evidence.androidHandlerOnly.length,5);
  assert.ok(evidence.androidRpc.every(item=>item.classification==='internal-transport'&&item.hostDispatch.consumer));
});
test('rejects an omitted Android guest RPC operation', async () => {
  const manifest=JSON.parse(await readCoreManifest(new URL('../docs/js-fidelity/core-bootstrap-census.json',import.meta.url),'utf8'));
  manifest.androidRpc.pop();
  assert.ok((await validateCoreSourceManifest(manifest)).some(error=>error.includes('androidRpc does not match current source extraction')));
});
test('rejects duplicate and unexpected Android RPC operations', async () => {
  const manifest=JSON.parse(await readCoreManifest(new URL('../docs/js-fidelity/core-bootstrap-census.json',import.meta.url),'utf8'));
  manifest.androidRpc.push(structuredClone(manifest.androidRpc[0]));
  const errors=await validateCoreSourceManifest(manifest);
  assert.ok(errors.some(error=>error.includes('duplicate Android RPC operations')));
  assert.ok(errors.some(error=>error.includes('androidRpc does not match current source extraction')));
});
test('rejects an unexpected Android RPC operation even when unique', async () => {
  const manifest=JSON.parse(await readCoreManifest(new URL('../docs/js-fidelity/core-bootstrap-census.json',import.meta.url),'utf8'));
  manifest.androidRpc.push({...structuredClone(manifest.androidRpc[0]), operation:'rpc.not-in-source'});
  const errors=await validateCoreSourceManifest(manifest);
  assert.ok(errors.some(error=>error.includes('androidRpc does not match current source extraction')));
});
test('rejects an incorrectly associated RPC owner or host route', async () => {
  const manifest=JSON.parse(await readCoreManifest(new URL('../docs/js-fidelity/core-bootstrap-census.json',import.meta.url),'utf8'));
  manifest.androidRpc.find(item=>item.operation==='node.call').hostDispatch.consumer='navigator';
  assert.ok((await validateCoreSourceManifest(manifest)).some(error=>error.includes('androidRpc does not match current source extraction')));
});
test('rejects public API classification for a private RPC transport operation', async () => {
  const manifest=JSON.parse(await readCoreManifest(new URL('../docs/js-fidelity/core-bootstrap-census.json',import.meta.url),'utf8'));
  manifest.androidRpc[0].classification='public-web-api';
  assert.ok((await validateCoreSourceManifest(manifest)).some(error=>error.includes('androidRpc does not match current source extraction')));
});
test('rejects a missing source-backed core global inventory row', async () => rejects(x => { x.members=x.members.filter(item=>item.id!=='global.Node'); }, 'core bootstrap global Node: missing GlobalThis inventory row'));
test('rejects an implemented status without a source registration', async () => rejects(x => { x.members.find(item=>item.id==='global.Node').android.implementation='absent'; }, 'source registration exists but android inventory says absent'));
test('rejects a missing required bootstrap/RPC source surface', async () => {
  const manifest=JSON.parse(await readCoreManifest(new URL('../docs/js-fidelity/core-bootstrap-census.json',import.meta.url),'utf8'));
  manifest.surfaces=manifest.surfaces.filter(item=>item.id!=='JS0A-SURF-RPC');
  assert.ok((await validateCoreSourceManifest(manifest)).some(error=>error.includes('core census missing required surface JS0A-SURF-RPC')));
});
test('keeps Node and EventTarget global exposure distinct by platform', async () => {
  const node=baseline.members.find(item=>item.id==='global.Node');
  const eventTarget=baseline.members.find(item=>item.id==='global.EventTarget');
  assert.equal(node.web.implementation,'absent');
  assert.equal(node.android.implementation,'implemented');
  assert.equal(eventTarget.web.implementation,'absent');
  assert.equal(eventTarget.android.implementation,'implemented');
});

const coreManifest = async () => JSON.parse(await readCoreManifest(new URL('../docs/js-fidelity/core-bootstrap-census.json',import.meta.url),'utf8'));
test('web census preserves repeated member names under distinct owners', async () => {
  const manifest = await coreManifest();
  const add = manifest.webMemberRegistrations.filter(item => item.member === 'addEventListener');
  assert.ok(add.some(item => item.apiInterface === 'EventTarget'));
  assert.ok(add.length >= 1);
  assert.equal(manifest.webCallbackRoutes.length, 77);
  assert.equal(manifest.reconciliation.webCallbackTerminalConsumersResolved, 7);
  assert.equal(manifest.reconciliation.webCallbackTerminalConsumersUnresolved, 70);
  assert.equal(manifest.webCallbackRoutes.find(item => item.callbackName === '__auroraReportQueueMicrotaskError').consumerContract.consumer, 'ScriptRuntime.onError');
  assert.equal(manifest.webGuestOperationContracts.find(item => item.id === 'global.queueMicrotask').terminalConsumer.symbol, 'executePendingJobs');
  for (const id of ['global.setTimeout','global.clearTimeout','global.setInterval','global.clearInterval','global.requestAnimationFrame','global.cancelAnimationFrame']) {
    const route=manifest.webCallbackRoutes.find(item=>item.consumerContract?.inventoryId===id);
    assert.ok(route, `${id} must have an extracted terminal consumer contract`);
    assert.ok(route.consumerContract.hostConsumers.length >= 3);
    assert.ok(route.consumerContract.dynamicEvidence.length > 0);
  }
});
test('rejects timer contract with incorrect terminal consumer or dynamic assertion', async () => {
  const manifest = await coreManifest();
  const route = manifest.webCallbackRoutes.find(item=>item.consumerContract?.inventoryId==='global.setTimeout');
  route.consumerContract.hostConsumers[0].owner = 'RenderEngine.unrelated';
  route.consumerContract.dynamicEvidence[0].id = 'invented.assertion';
  assert.ok((await validateCoreSourceManifest(manifest, baseline)).some(error => error.includes('webCallbackRoutes does not match current source extraction')));
});
test('rejects an omitted web callback route', async () => {
  const manifest = await coreManifest(); manifest.webCallbackRoutes.pop();
  assert.ok((await validateCoreSourceManifest(manifest, baseline)).some(error => error.includes('webCallbackRoutes does not match current source extraction')));
});
test('rejects an unexpected web member registration', async () => {
  const manifest = await coreManifest(); manifest.webMemberRegistrations.push({...structuredClone(manifest.webMemberRegistrations[0]), member:'notInSource'});
  assert.ok((await validateCoreSourceManifest(manifest, baseline)).some(error => error.includes('webMemberRegistrations does not match current source extraction')));
});
test('rejects a duplicate web callback registration record', async () => {
  const manifest = await coreManifest(); manifest.webCallbackRoutes.push(structuredClone(manifest.webCallbackRoutes[0]));
  assert.ok((await validateCoreSourceManifest(manifest, baseline)).some(error => error.includes('webCallbackRoutes does not match current source extraction')));
});
test('rejects incorrect web callback owner or consumer association', async () => {
  const manifest = await coreManifest(); manifest.webCallbackRoutes[0].registration.ownerMethod='Navigator';
  assert.ok((await validateCoreSourceManifest(manifest, baseline)).some(error => error.includes('webCallbackRoutes does not match current source extraction')));
});
test('rejects public classification for an internal callback adapter', async () => {
  const manifest = await coreManifest(); const adapter=manifest.webCallbackRoutes.find(item=>item.callbackFactoryParameter); adapter.classification='guest-visible-callback';
  assert.ok((await validateCoreSourceManifest(manifest, baseline)).some(error => error.includes('webCallbackRoutes does not match current source extraction')));
});
test('rejects contradictory web platform disposition', async () => {
  const manifest = await coreManifest(); manifest.surfaces.find(item=>item.id==='JS0A-SURF-WEB-BOOTSTRAP').platformDispositions.web='partial';
  assert.ok((await validateCoreSourceManifest(manifest, baseline)).some(error => error.includes('web platform disposition contradicts derived evidence')));
});
test('rejects a closed surface with unresolved required scopes', async () => {
  const manifest = await coreManifest(); const surface=manifest.surfaces.find(item=>item.id==='JS0A-SURF-RPC'); surface.disposition='closed'; surface.platformDispositions.web='closed';
  assert.ok((await validateCoreSourceManifest(manifest, baseline)).some(error => error.includes('disposition closed contradicts')));
});

test('classList helper registrations are owned by DOMTokenList', async () => {
  const evidence = await extractCoreSourceEvidence();
  for (const name of ['add','remove','toggle','contains','replace','item','forEach']) {
    assert.ok(evidence.webMemberRegistrations.some(item => item.member === name && item.apiInterface === 'DOMTokenList'), `${name} must resolve through classListTarget`);
    assert.equal(evidence.webMemberRegistrations.some(item => item.member === name && item.apiInterface === 'Element' && item.ownerExpression === 'classListTarget'), false);
  }
});

test('negated document wrapper condition keeps ownerDocument on Node', async () => {
  const evidence = await extractCoreSourceEvidence();
  const registration = evidence.webMemberRegistrations.find(item => item.member === 'ownerDocument' && item.owner === 'defineNodeProperties');
  assert.ok(registration);
  assert.equal(registration.apiInterface, 'Node');
  assert.ok(registration.conditions.some(condition => condition.expression.includes('isDocument') && condition.polarity === false));
});

test('web RPC cannot close while terminal consumer contracts are unresolved', async () => {
  const manifest = await coreManifest();
  const rpc = manifest.surfaces.find(item => item.id === 'JS0A-SURF-RPC');
  assert.ok(rpc.unresolvedScopes.includes('rpc.web.terminal-consumer-contracts-unresolved'));
  rpc.unresolvedScopes = rpc.unresolvedScopes.filter(scope => scope !== 'rpc.web.terminal-consumer-contracts-unresolved');
  rpc.remaining = [...rpc.unresolvedScopes];
  rpc.disposition = 'closed';
  rpc.platformDispositions.web = 'closed';
  assert.ok((await validateCoreSourceManifest(manifest, baseline)).some(error => error.includes('unresolved scopes do not match independently derived source evidence')));
});
