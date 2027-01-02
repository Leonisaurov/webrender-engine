#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pw from '../tests/cdp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const expectedWptRevision = '542a238f92a317d1c6bb0e4a172f8d75904b3435';
const expectedChrome = { product: 'Chrome/158.0.8127.88', revision: '1727472', archiveSha256: '59e3b43f8b3aaa292238fbdcfb36a93127debd53e212510dcdc2cc8812b4b57e' };
const runtimeSha256 = '105c3bed22d457e43e3d1c3c1c6959fda62a8fe06f0fc8a985303c3a2be72232';
const hash = value => createHash('sha256').update(value).digest('hex');
const readJson = file => JSON.parse(readFileSync(path.join(root, file), 'utf8'));
const parseArgs = () => {
  const args = process.argv.slice(2);
  const take = name => {
    const index = args.indexOf(name);
    if (index < 0 || !args[index + 1]) throw new Error(`missing ${name} value`);
    return path.resolve(args[index + 1]);
  };
  return { wpt: take('--wpt'), output: take('--output'), baseUrl: process.env.BASE_URL ?? 'http://127.0.0.1:3000' };
};

export function equalJson(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

export function classifyAssertion(expected, aurora, chromium, executionError = null) {
  const auroraPass = executionError === null && equalJson(expected, aurora);
  const chromiumPass = equalJson(expected, chromium);
  const sameImplementations = equalJson(aurora, chromium);
  let discrepancyCategory;
  if (executionError) discrepancyCategory = 'AURORA_EXECUTION_FAILURE';
  else if (auroraPass && chromiumPass) discrepancyCategory = 'NONE';
  else if (auroraPass && !chromiumPass) discrepancyCategory = 'CHROMIUM_NORMATIVE_DISCREPANCY';
  else if (!auroraPass && chromiumPass) discrepancyCategory = 'AURORA_IMPLEMENTATION_FAILURE';
  else if (sameImplementations) discrepancyCategory = 'SHARED_NORMATIVE_FAILURE';
  else discrepancyCategory = 'UNRESOLVED_DIVERGENCE';
  return { assertionStatus: auroraPass ? 'PASS' : 'FAIL', chromiumStatus: chromiumPass ? 'PASS' : 'FAIL', oracleAgreement: sameImplementations, discrepancyCategory };
}

export function validateLabReport(report, fixtures, wptSelection, normative) {
  if (!report || report.schemaVersion !== 2 || report.execution?.status !== 'COMPLETED') throw new Error('Differential lab report did not complete with schema version 2');
  if (report.integrity?.status !== 'PASSED' || !Array.isArray(report.integrity.checks) || report.integrity.checks.length < 4 || report.integrity.checks.some(item => item.status !== 'PASSED')) throw new Error('Differential laboratory integrity self-tests did not pass');
  if (!/^[a-f0-9]{40}$/.test(report.execution.candidateSha ?? '')) throw new Error('Missing candidate SHA');
  if (!report.runtime?.artifactSha256 || report.runtime.artifactSha256 !== runtimeSha256 || report.runtime.layer !== 'aurora-quickjs-page-guest') throw new Error('Invalid Aurora guest runtime identity');
  const identity = report.runtime.identityProbe;
  if (!identity || !['_ScriptRuntime','ScriptRuntime'].includes(identity.runtimeClass) || identity.runtimeCoreClass !== 'QuickJSRuntime' || identity.hostHasGuestGlobal !== false || identity.guestValue !== 92341 || identity.processType !== 'undefined' || identity.requireType !== 'undefined') throw new Error('Missing or invalid actual QuickJS guest identity probe');
  if (report.environment?.chromium?.product !== expectedChrome.product || report.environment.chromium.archiveSha256 !== expectedChrome.archiveSha256) throw new Error('Chromium identity does not match pinned Chrome for Testing');
  if (report.corpus?.wptRevision !== expectedWptRevision || wptSelection.revision !== expectedWptRevision) throw new Error('WPT revision is missing or mismatched');
  if (!Array.isArray(report.cases) || report.cases.length !== fixtures.cases.length || report.cases.length === 0) throw new Error('Missing expected case records or zero executed cases');
  const refIds = new Set(normative.references.map(item => item.id));
  const wptById = new Map(wptSelection.files.map(item => [item.caseId, item]));
  const cases = new Set(), assertions = new Set();
  let assertionsSelected = 0, assertionsExecuted = 0, assertionsPassed = 0, assertionsFailed = 0, chromiumAssertionsFailed = 0, exactAgreement = 0;
  let casesWithExecutionFailure = 0, casesWithAuroraConformanceFailure = 0, casesWithChromiumNormativeDiscrepancy = 0;
  for (let index = 0; index < fixtures.cases.length; index++) {
    const spec = fixtures.cases[index], item = report.cases[index];
    if (!item || item.id !== spec.id || cases.has(item.id)) throw new Error(`Missing, reordered, or duplicate case: ${spec.id}`);
    if (item.candidateSha !== report.execution.candidateSha || item.runtimeIdentity?.layer !== report.runtime.layer || item.runtimeIdentity?.artifactSha256 !== report.runtime.artifactSha256 || item.chromiumIdentity?.product !== expectedChrome.product || !Array.isArray(item.sourceSurfaceIds) || !item.sourceSurfaceIds.length) throw new Error(`Missing case environment or source ownership evidence: ${spec.id}`);
    if (!['MEASURED','EXECUTION_FAILURE','TIMED_OUT','UNSUPPORTED'].includes(item.executionStatus)) throw new Error(`Invalid execution status for ${item.id}`);
    if (item.executionStatus === 'EXECUTION_FAILURE') casesWithExecutionFailure++;
    if (spec.id === 'classic-microtask-lifecycle' && !['complete','incomplete','execution-failure','timed-out'].includes(item.asyncCompletionStatus)) throw new Error('Missing explicit asynchronous completion status');
    cases.add(item.id);
    const fixtureSha = hash(`${spec.fixtureHtml}\0${spec.setupSource ?? ''}\0${spec.probeSource}`);
    if (item.fixtureSha256 !== fixtureSha) throw new Error(`Fixture hash mismatch: ${item.id}`);
    const upstream = wptById.get(spec.upstreamCaseId);
    if (!upstream || item.upstream?.path !== upstream.path || item.upstream?.sourceSha256 !== upstream.sha256 || item.upstream?.revision !== expectedWptRevision || item.upstream?.kind !== 'wpt-derived') throw new Error(`Missing or invalid WPT source metadata: ${item.id}`);
    if (!Array.isArray(item.assertions) || item.assertions.length !== spec.assertions.length) throw new Error(`Missing expected assertions: ${item.id}`);
    let caseAuroraFailure = false, caseChromiumDiscrepancy = false;
    for (let j = 0; j < spec.assertions.length; j++) {
      const expected = spec.assertions[j], observed = item.assertions[j];
      const assertionId = `${item.id}.${expected.id}`;
      if (observed?.id !== assertionId || assertions.has(assertionId)) throw new Error(`Missing or duplicate assertion record: ${assertionId}`);
      if (observed.candidateSha !== report.execution.candidateSha || observed.fixtureSha256 !== item.fixtureSha256 || observed.runtimeIdentity?.artifactSha256 !== report.runtime.artifactSha256 || observed.chromiumIdentity?.product !== expectedChrome.product || observed.upstream?.revision !== expectedWptRevision || !observed.reproductionCommand) throw new Error(`Missing assertion provenance: ${assertionId}`);
      assertions.add(assertionId); assertionsSelected++;
      if (!Object.hasOwn(observed, 'expected') || !Object.hasOwn(observed, 'aurora') || !Object.hasOwn(observed, 'chromium')) throw new Error(`Incomplete typed observations: ${assertionId}`);
      if (!equalJson(observed.expected, expected.expected)) throw new Error(`Expected value changed after case selection: ${assertionId}`);
      if (!Array.isArray(observed.normativeReferences) || !observed.normativeReferences.length || observed.normativeReferences.some(id => !refIds.has(id))) throw new Error(`Invalid normative reference: ${assertionId}`);
      if (!['PASS','FAIL'].includes(observed.assertionStatus) || !['PASS','FAIL'].includes(observed.chromiumStatus)) throw new Error(`Invalid assertion outcome: ${assertionId}`);
      if (!['availability','descriptor','direct-behavior','negative-behavior','integration'].includes(observed.evidenceKind)) throw new Error(`Invalid assertion evidence kind: ${assertionId}`);
      const derived = classifyAssertion(observed.expected, observed.aurora, observed.chromium, observed.executionError ?? null);
      for (const field of ['assertionStatus','chromiumStatus','oracleAgreement','discrepancyCategory']) if (observed[field] !== derived[field]) throw new Error(`Outcome mismatch for ${assertionId}.${field}`);
      if (!['MEASURED','EXECUTION_FAILURE','TIMED_OUT','UNSUPPORTED'].includes(observed.measurementStatus)) throw new Error(`Invalid assertion measurement status: ${assertionId}`);
      if ((item.executionStatus === 'MEASURED') !== (observed.measurementStatus === 'MEASURED')) throw new Error(`Case/assertion execution status contradicts: ${assertionId}`);
      if (observed.measurementStatus === 'MEASURED') {
        assertionsExecuted++;
        if (derived.assertionStatus === 'PASS') assertionsPassed++; else { assertionsFailed++; caseAuroraFailure = true; }
        if (derived.chromiumStatus === 'FAIL') { chromiumAssertionsFailed++; caseChromiumDiscrepancy = true; }
      }
      // Agreement is an execution measurement only. Unsupported, timed out,
      // and failed setup records may happen to contain equal placeholders;
      // those are not guest/oracle observations.
      if (observed.measurementStatus === 'MEASURED' && derived.oracleAgreement) exactAgreement++;
    }
    if (caseAuroraFailure) casesWithAuroraConformanceFailure++;
    if (caseChromiumDiscrepancy) casesWithChromiumNormativeDiscrepancy++;
  }
  const casesMeasured = report.cases.filter(item => item.executionStatus === 'MEASURED').length;
  const casesTimedOut = report.cases.filter(item => item.executionStatus === 'TIMED_OUT').length;
  const casesUnsupported = report.cases.filter(item => item.executionStatus === 'UNSUPPORTED').length;
  if (report.counts?.casesSelected !== fixtures.cases.length || report.counts?.casesExecuted !== cases.size || report.counts?.casesMeasured !== casesMeasured || report.counts?.casesWithExecutionFailure !== casesWithExecutionFailure || report.counts?.casesWithFailure !== casesWithExecutionFailure || report.counts?.casesWithAuroraConformanceFailure !== casesWithAuroraConformanceFailure || report.counts?.casesWithChromiumNormativeDiscrepancy !== casesWithChromiumNormativeDiscrepancy || report.counts?.assertionsSelected !== assertionsSelected || report.counts?.assertionsExecuted !== assertionsExecuted || report.counts?.assertionsExecuted === 0 || report.counts?.assertionsPassed !== assertionsPassed || report.counts?.assertionsFailed !== assertionsFailed || report.counts?.chromiumAssertionsFailed !== chromiumAssertionsFailed || report.counts?.exactAuroraChromiumAgreement !== exactAgreement) throw new Error('Report totals do not match explicit case/assertion records');
  if (report.counts.casesTimedOut !== casesTimedOut || report.counts.casesUnsupported !== casesUnsupported) throw new Error('Timeout/unsupported totals do not match explicit case records');
  if (report.counts.casesOmitted !== 0 || report.counts.assertionsOmitted !== 0) throw new Error('Expected case/assertion records were omitted');
  if (!/^[a-f0-9]{64}$/.test(report.provenance?.fixtureManifestSha256 ?? '') || !/^[a-f0-9]{64}$/.test(report.provenance?.wptSelectionSha256 ?? '') || !/^[a-f0-9]{64}$/.test(report.provenance?.lockfileSha256 ?? '')) throw new Error('Missing or invalid evidence input fingerprints');
  return { cases: cases.size, assertions: assertionsSelected, measuredAssertions: assertionsExecuted, casesWithAuroraConformanceFailure, casesWithChromiumNormativeDiscrepancy };
}

export function validateArtifactSet(directory, report) {
  for (const name of ['results.json', 'environment-manifest.json', 'discrepancy-register.json', 'guest-exposure-reconciliation.json']) {
    const file = path.join(directory, name);
    if (!existsSync(file)) throw new Error(`Missing differential evidence artifact: ${name}`);
    const value = JSON.parse(readFileSync(file, 'utf8'));
    const artifactSha = name === 'results.json' ? value.execution?.candidateSha : (value.candidateSha ?? value.execution?.candidateSha);
    if (artifactSha !== report.execution.candidateSha) throw new Error(`Artifact candidate SHA mismatch: ${name}`);
  }
  return true;
}

export function validateSelectionManifest(selection, fixtures, wptSelection, inventory) {
  if (!selection || selection.schemaVersion !== 1 || !selection.selectionFrozenBeforeCandidateExecution || !Array.isArray(selection.groups) || selection.groups.length === 0) throw new Error('Missing frozen Web API selection groups');
  const fixtureIds = new Set(fixtures.cases.map(item => item.id));
  const sourceSurfaceIds = new Set((inventory?.sourceSurfaces ?? []).map(item => item.id));
  const capabilityIds = new Set((inventory?.members ?? []).map(item => item.id));
  if (!sourceSurfaceIds.size) throw new Error('Missing inventory source-surface register');
  for (const spec of fixtures.cases) {
    if (spec.unsupportedPrerequisite) {
      const cap = (inventory?.members ?? []).find(item => item.id === spec.unsupportedPrerequisite.capabilityId);
      if (!cap || cap.web?.implementation !== 'absent' || !spec.unsupportedPrerequisite.reason) throw new Error(`Unsupported prerequisite lacks source-backed absence: ${spec.id}`);
    }
    if (!Array.isArray(spec.sourceSurfaceIds) || !spec.sourceSurfaceIds.length || spec.sourceSurfaceIds.some(id => !sourceSurfaceIds.has(id))) throw new Error(`Fixture has missing or unknown source surface: ${spec.id}`);
    for (const assertion of spec.assertions) for (const id of assertion.inventoryCapabilityIds ?? []) if (!capabilityIds.has(id)) throw new Error(`Assertion references missing inventory capability: ${spec.id}.${assertion.id}.${id}`);
  }
  const groupIds = new Set();
  for (const group of selection.groups) {
    if (!group.id || groupIds.has(group.id) || !Array.isArray(group.cases) || group.cases.length === 0) throw new Error(`Invalid or duplicate selection group: ${group.id}`);
    groupIds.add(group.id);
    if (!Array.isArray(group.sourceSurfaceIds) || group.sourceSurfaceIds.length === 0 || group.sourceSurfaceIds.some(id => !sourceSurfaceIds.has(id))) throw new Error(`Selection group has missing or unknown source surface: ${group.id}`);
    for (const id of group.capabilityIds ?? []) if (!capabilityIds.has(id)) throw new Error(`Selection group references missing inventory capability: ${group.id}.${id}`);
    for (const id of group.cases) if (!fixtureIds.has(id)) throw new Error(`Selection references missing fixture case: ${group.id}.${id}`);
  }
  const selectedFixtureIds = new Set(selection.groups.flatMap(group => group.cases));
  if (selectedFixtureIds.size !== fixtureIds.size || [...fixtureIds].some(id => !selectedFixtureIds.has(id))) throw new Error('Web API selection omits one or more frozen fixture cases');
  const referencedWptCaseIds = new Set(fixtures.cases.map(item => item.upstreamCaseId));
  const listedWptCaseIds = new Set(wptSelection.files.map(item => item.caseId));
  if (referencedWptCaseIds.size !== listedWptCaseIds.size || [...listedWptCaseIds].some(id => !referencedWptCaseIds.has(id))) throw new Error('WPT selection contains unreferenced sources or fixture sources are missing');
  const refs = selection.groups.flatMap(group => group.capabilityIds ?? []);
  if (selection.counts?.groups !== selection.groups.length || selection.counts?.capabilityReferences !== refs.length || selection.counts?.uniqueCapabilityIds !== new Set(refs).size) throw new Error('Web API selection counts do not match enumerated groups and capability IDs');
  if (wptSelection.revision !== expectedWptRevision || wptSelection.selectedFiles !== wptSelection.files?.length || wptSelection.adaptedCaseSources !== wptSelection.files.filter(item => item.adaptation?.kind === 'wpt-derived').length || wptSelection.unmodifiedUpstreamCases !== wptSelection.files.filter(item => item.adaptation?.kind === 'unmodified-upstream').length) throw new Error('WPT selection totals or revision do not reconcile');
  return { groups: groupIds.size, capabilityReferences: refs.length, wptFiles: wptSelection.files.length };
}

function resolveGuestValue(record, assertion) {
  if (Array.isArray(record.measurement)) {
    const value = record.measurement;
    if (record.caseMode === 'pointer' && assertion.valueKey === 'eventTypes') return value.map(item => item.type);
    if (record.caseMode === 'pointer' && assertion.valueKey === 'clickConstructor') return value.find(item => item.type === 'click')?.constructor ?? null;
    if (record.caseMode === 'pointer' && assertion.valueKey === 'pointerIdsEqual') {
      const items = value.filter(item => ['pointerdown','pointerup','click'].includes(item.type));
      return items.length === 3 && items[0].pointerId === items[1].pointerId && items[1].pointerId === items[2].pointerId;
    }
    if (record.caseMode === 'keyboard' && assertion.valueKey === 'eventTypes') return value.map(item => item.type);
    if (record.caseMode === 'keyboard' && assertion.valueKey === 'plainKeypress') return value.some(item => item.type === 'keypress' && item.key.toLowerCase() === 'a' && !item.ctrlKey);
    if (record.caseMode === 'keyboard' && assertion.valueKey === 'shortcutKeypress') return value.some(item => item.type === 'keypress' && item.key.toLowerCase() === 'v' && item.ctrlKey);
  }
  if (assertion.valueKey === 'runtimeExceptionObserved') return record.runtimeExceptionObserved;
  if (!record.measurement || !Object.hasOwn(record.measurement, assertion.valueKey)) return undefined;
  const value = record.measurement[assertion.valueKey];
  if (record.caseMode === 'pointer' && assertion.valueKey === 'eventTypes') return value.map(item => item.type);
  if (record.caseMode === 'pointer' && assertion.valueKey === 'clickConstructor') return value.find(item => item.type === 'click')?.constructor ?? null;
  if (record.caseMode === 'pointer' && assertion.valueKey === 'pointerIdsEqual') {
    const items = value.filter(item => ['pointerdown','pointerup','click'].includes(item.type));
    return items.length === 3 && items[0].pointerId === items[1].pointerId && items[1].pointerId === items[2].pointerId;
  }
  if (record.caseMode === 'keyboard' && assertion.valueKey === 'eventTypes') return value.map(item => item.type);
  if (record.caseMode === 'keyboard' && assertion.valueKey === 'plainKeypress') return value.some(item => item.type === 'keypress' && item.key.toLowerCase() === 'a' && !item.ctrlKey);
  if (record.caseMode === 'keyboard' && assertion.valueKey === 'shortcutKeypress') return value.some(item => item.type === 'keypress' && item.key.toLowerCase() === 'v' && item.ctrlKey);
  return value;
}

async function mountOracle(page, html, baseUrl) {
  return page.evaluate(markup => {
    document.open();
    window.__js0cErrors = [];
    window.addEventListener('error', event => window.__js0cErrors.push(String(event.message ?? event.error?.message ?? 'error')));
    document.write(markup); document.close();
  }, html).then(async () => { await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 0))); });
}

async function mountAurora(page, html, url) {
  return page.evaluate(async ({ markup, virtualUrl }) => {
    const engine = window.__ENGINE__;
    if (!engine) throw new Error('Aurora RenderEngine is not present on the application page');
    const before = engine.consoleEntries.length;
    await engine.loadDocument(markup, virtualUrl);
    await engine.ensureScriptRuntime();
    engine.invalidate('style'); engine.flushLayout(); engine.paint();
    return { before, runtimeClass: engine.scriptRuntime?.constructor?.name ?? null, runtimeCoreClass: engine.scriptRuntime?.vm?.constructor?.name ?? null };
  }, { markup: html, virtualUrl: url });
}

async function evalGuest(page, source) {
  return page.evaluate(code => {
    const engine = window.__ENGINE__;
    const before = engine.consoleEntries.length;
    const raw = engine.scriptRuntime.evalScript(`JSON.stringify(${code})`, '<js0c1-probe>');
    if (raw === undefined) {
      const newErrors = engine.consoleEntries.slice(before).map(item => item.parts.join(' '));
      return newErrors.length ? { ok: false, value: null, diagnostic: newErrors.join('\n') } : { ok: true, value: null, diagnostic: null };
    }
    if (typeof raw !== 'string') return { ok: false, value: null, diagnostic: `guest returned ${typeof raw}` };
    try { return { ok: true, value: JSON.parse(raw), diagnostic: null }; }
    catch (error) { return { ok: false, value: null, diagnostic: `guest JSON result parse failed: ${error.message}` }; }
  }, source);
}

async function evalOracle(page, source) {
  return page.evaluate(code => {
    try { return { ok: true, value: (0, eval)(code), diagnostic: null }; }
    catch (error) { return { ok: false, value: null, diagnostic: `${error.name}: ${error.message}` }; }
  }, source);
}

async function dispatchPointer(browserPage, x, y) {
  await browserPage.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
  await browserPage.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await browserPage.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
}

async function dispatchKeyboard(browserPage) {
  const send = fields => browserPage.send('Input.dispatchKeyEvent', fields);
  await send({ type: 'keyDown', key: 'a', code: 'KeyA', text: 'a', unmodifiedText: 'a', windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65 });
  await send({ type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65 });
  await send({ type: 'keyDown', key: 'Control', code: 'ControlLeft', windowsVirtualKeyCode: 17, nativeVirtualKeyCode: 17 });
  await send({ type: 'keyDown', key: 'v', code: 'KeyV', modifiers: 2, windowsVirtualKeyCode: 86, nativeVirtualKeyCode: 86 });
  await send({ type: 'keyUp', key: 'v', code: 'KeyV', modifiers: 2, windowsVirtualKeyCode: 86, nativeVirtualKeyCode: 86 });
  await send({ type: 'keyUp', key: 'Control', code: 'ControlLeft', modifiers: 0, windowsVirtualKeyCode: 17, nativeVirtualKeyCode: 17 });
}

async function runInputCase(spec, auroraPage, oraclePage, mountState, baseUrl) {
  const setupAurora = await evalGuest(auroraPage, spec.setupSource);
  const setupOracle = await evalOracle(oraclePage, spec.setupSource);
  if (!setupAurora.ok || !setupOracle.ok) throw new Error(`input setup failed (${spec.id}): Aurora=${setupAurora.diagnostic}, Chromium=${setupOracle.diagnostic}`);
  const guestInstall = await evalGuest(auroraPage, `(()=>({targetPresent:!!document.getElementById('target'),recordsPresent:Array.isArray(globalThis.${spec.mode === 'pointer' ? '__js0cPointerEvents' : '__js0cKeys'})}))()`);
  const nativeInstall = await evalOracle(oraclePage, `(()=>({targetPresent:!!document.getElementById('target'),recordsPresent:Array.isArray(globalThis.${spec.mode === 'pointer' ? '__js0cPointerEvents' : '__js0cKeys'})}))()`);
  if (!guestInstall.ok || !nativeInstall.ok || !guestInstall.value?.targetPresent || !nativeInstall.value?.targetPresent || !guestInstall.value?.recordsPresent || !nativeInstall.value?.recordsPresent) throw new Error(`input listener installation control failed (${spec.id})`);
  await auroraPage.evaluate(mode => {
    const e = window.__ENGINE__, c = e.canvas;
    window.__js0cHostInput = [];
    for (const type of mode === 'pointer' ? ['pointerdown','pointerup','click'] : ['keydown','keypress','keyup']) { const record = event => window.__js0cHostInput.push({ type:event.type, trusted:event.isTrusted, targetTag:event.target?.tagName ?? null, targetIsCanvas:event.target===c, key:event.key ?? null, currentTarget:event.currentTarget===c?'canvas':event.currentTarget===window?'window':'document' }); c.addEventListener(type,record,true); window.addEventListener(type,record,true); document.addEventListener(type,record,true); }
  }, spec.mode);
  const auroraHostBefore = await auroraPage.evaluate(() => {
    const c = window.__ENGINE__.canvas, r = c.getBoundingClientRect(), style = getComputedStyle(c);
    return { tagName: c.tagName, visible: r.width > 0 && r.height > 0 && style.display !== 'none' && style.visibility !== 'hidden', rect: { x:r.x,y:r.y,width:r.width,height:r.height }, viewport: window.__ENGINE__.viewport, activeElementIsCanvas: document.activeElement === c };
  });
  if (auroraHostBefore.tagName !== 'CANVAS' || !auroraHostBefore.visible || !auroraHostBefore.rect.width || !auroraHostBefore.rect.height) throw new Error(`Aurora canvas is not visible for real input (${spec.id}): ${JSON.stringify(auroraHostBefore)}`);
  if (spec.mode === 'pointer') {
    const guestRect = await evalGuest(auroraPage, `(()=>{const r=document.getElementById('target').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()`);
    const canvasRect = await auroraPage.evaluate(() => { const e=window.__ENGINE__, r=e.canvas.getBoundingClientRect(); return {left:r.left,top:r.top,width:r.width,height:r.height,viewport:e.viewport}; });
    const nativeRect = await oraclePage.evaluate(() => { const r=document.getElementById('target').getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height}; });
    if (!guestRect.ok || guestRect.value.width <= 0 || guestRect.value.height <= 0 || nativeRect.width <= 0 || nativeRect.height <= 0) throw new Error(`pointer target geometry is not positive (${spec.id})`);
    const gxOutside = canvasRect.left + 5 * canvasRect.width / canvasRect.viewport.width;
    const gyOutside = canvasRect.top + 5 * canvasRect.height / canvasRect.viewport.height;
    const gx = canvasRect.left + (guestRect.value.x + guestRect.value.width/2) * canvasRect.width / canvasRect.viewport.width;
    const gy = canvasRect.top + (guestRect.value.y + guestRect.value.height/2) * canvasRect.height / canvasRect.viewport.height;
    await dispatchPointer(auroraPage, gxOutside, gyOutside);
    var auroraNegativeControlCount = (await evalGuest(auroraPage, `globalThis.__js0cPointerEvents.length`)).value;
    await dispatchPointer(auroraPage, gx, gy);
    await dispatchPointer(oraclePage, 5, 5);
    var chromiumNegativeControlCount = await oraclePage.evaluate(() => globalThis.__js0cPointerEvents.length);
    await dispatchPointer(oraclePage, nativeRect.x + nativeRect.width/2, nativeRect.y + nativeRect.height/2);
  } else {
    await evalGuest(auroraPage, `document.getElementById('target').blur()`);
    await evalOracle(oraclePage, `document.getElementById('target').blur()`);
    await auroraPage.evaluate(() => window.__ENGINE__.canvas.focus());
    const negativeFocus = await auroraPage.evaluate(() => document.activeElement === window.__ENGINE__.canvas);
    if (!negativeFocus) throw new Error(`Aurora host page did not focus input canvas (${spec.id})`);
    await dispatchKeyboard(auroraPage);
    await dispatchKeyboard(oraclePage);
    var auroraNegativeControlCount = (await evalGuest(auroraPage, `globalThis.__js0cKeys.length`)).value;
    var chromiumNegativeControlCount = await oraclePage.evaluate(() => globalThis.__js0cKeys.length);
    await evalGuest(auroraPage, `document.getElementById('target').focus()`);
    await evalOracle(oraclePage, `document.getElementById('target').focus()`);
    await auroraPage.evaluate(() => window.__ENGINE__.canvas.focus());
    await dispatchKeyboard(auroraPage);
    await dispatchKeyboard(oraclePage);
  }
  await auroraPage.evaluate(() => new Promise(resolve => setTimeout(resolve, 0)));
  await oraclePage.evaluate(() => new Promise(resolve => setTimeout(resolve, 0)));
  const guest = await evalGuest(auroraPage, spec.probeSource);
  const native = await evalOracle(oraclePage, spec.probeSource);
  const errors = await auroraPage.evaluate(before => window.__ENGINE__.consoleEntries.slice(before).map(item => item.parts.join(' ')), mountState.before);
  const inputDiagnostics = {
    guestListenerInstall: guestInstall.value,
    chromiumListenerInstall: nativeInstall.value,
    auroraCanvasBeforeInput: auroraHostBefore,
    auroraCanvasAfterInput: await auroraPage.evaluate(() => ({ activeElementIsCanvas: document.activeElement === window.__ENGINE__.canvas, hostInput: window.__js0cHostInput ?? [] })),
    auroraGuestTargetRect: spec.mode === 'pointer' ? (await evalGuest(auroraPage, `(()=>{const r=document.getElementById('target').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()`)).value : null,
    chromiumGuestTargetRect: spec.mode === 'pointer' ? await oraclePage.evaluate(() => { const r=document.getElementById('target').getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height}; }) : null,
    chromiumTargetEventsTrusted: await oraclePage.evaluate(() => (globalThis.__js0cPointerEvents ?? globalThis.__js0cKeys ?? []).every(event => event.isTrusted === true)),
    negativeControl: { auroraTargetEventsBeforePositiveInput: auroraNegativeControlCount, chromiumTargetEventsBeforePositiveInput: chromiumNegativeControlCount, expected: 0 },
  };
  const hostInputReceived = (inputDiagnostics.auroraCanvasAfterInput.hostInput?.length ?? 0) > 0;
  if (!hostInputReceived) inputDiagnostics.controlFailure = 'No trusted real-input event reached the Aurora host page capture targets; guest event absence is not interpreted as an engine conformance result.';
  if (inputDiagnostics.negativeControl.auroraTargetEventsBeforePositiveInput !== 0 || inputDiagnostics.negativeControl.chromiumTargetEventsBeforePositiveInput !== 0) inputDiagnostics.controlFailure = `Negative-control input reached the target before positive input (Aurora=${inputDiagnostics.negativeControl.auroraTargetEventsBeforePositiveInput}, Chromium=${inputDiagnostics.negativeControl.chromiumTargetEventsBeforePositiveInput}); this experiment is not used as conformance evidence.`;
  if (!inputDiagnostics.chromiumTargetEventsTrusted || !(await oraclePage.evaluate(() => (globalThis.__js0cPointerEvents ?? globalThis.__js0cKeys ?? []).length))) throw new Error(`Chromium trusted-input positive control failed (${spec.id})`);
  if (spec.mode === 'keyboard' && !inputDiagnostics.auroraCanvasAfterInput.activeElementIsCanvas) throw new Error(`Aurora page focus left the production input canvas after keyboard input (${spec.id})`);
  return { guest, native, guestErrors: errors, nativeErrors: await oraclePage.evaluate(() => window.__js0cErrors ?? []), inputDiagnostics, unsupportedReason: inputDiagnostics.controlFailure ?? (hostInputReceived ? null : 'No trusted real-input event reached the Aurora host page capture targets; guest event absence is not interpreted as an engine conformance result.') };
}

async function runNetworkCase(spec, auroraPage, oraclePage) {
  const guestSetup = await evalGuest(auroraPage, spec.setupSource);
  const nativeSetup = await evalOracle(oraclePage, spec.setupSource.replaceAll('/aurora/', '/chromium/').replace("__js0c2Side='aurora'", "__js0c2Side='chromium'"));
  if (!guestSetup.ok || !nativeSetup.ok) throw new Error(`network setup failed (${spec.id}): Aurora=${guestSetup.diagnostic}, Chromium=${nativeSetup.diagnostic}`);
  const deadline = Date.now() + 8000;
  let guest, native;
  while (Date.now() < deadline) {
    [guest, native] = await Promise.all([evalGuest(auroraPage, spec.probeSource), evalOracle(oraclePage, spec.probeSource)]);
    if (!guest.ok || !native.ok || guest.value?.done === true && native.value?.done === true) break;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  const timedOut = guest?.ok && native?.ok && !(guest.value?.done === true && native.value?.done === true);
  if (timedOut) return { guest, native, timedOut: true, guestErrors: [], nativeErrors: [], resourceTiming: null };
  const resourceTiming = { aurora: await auroraPage.evaluate(() => performance.getEntriesByType('resource').filter(x => x.name.includes('/__js0c2__/')).map(x => ({ name:x.name, initiatorType:x.initiatorType, duration:x.duration, transferSize:x.transferSize, responseStatus:x.responseStatus ?? null }))), chromium: await oraclePage.evaluate(() => performance.getEntriesByType('resource').filter(x => x.name.includes('/__js0c2__/')).map(x => ({ name:x.name, initiatorType:x.initiatorType, duration:x.duration, transferSize:x.transferSize, responseStatus:x.responseStatus ?? null }))) };
  const guestErrors = await auroraPage.evaluate(before => window.__ENGINE__.consoleEntries.slice(before).map(item => item.parts.join(' ')), 0);
  return { guest, native, timedOut: false, guestErrors, resourceTiming, nativeErrors: await oraclePage.evaluate(() => window.__js0cErrors ?? []) };
}

async function shaFile(file) {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(file)) h.update(chunk);
  return h.digest('hex');
}

export async function runLab(options = parseArgs()) {
  const fixtures = readJson('docs/js-fidelity/differential-fixtures.json');
  const wptSelection = readJson('docs/js-fidelity/wpt-selection.json');
  const webSelection = readJson('docs/js-fidelity/web-api-selection.json');
  const normative = readJson('docs/js-fidelity/web-api-normative-references.json');
  const inventory = readJson('docs/js-fidelity/inventory.json');
  validateSelectionManifest(webSelection, fixtures, wptSelection, inventory);
  const wptPath = options.wpt;
  const wptSha = execFileSync('git', ['-C', wptPath, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  if (wptSha !== expectedWptRevision) throw new Error(`WPT checkout must be ${expectedWptRevision}; got ${wptSha}`);
  for (const source of wptSelection.files) {
    const sourcePath = path.resolve(wptPath, source.path);
    if (!sourcePath.startsWith(path.resolve(wptPath) + path.sep) || !existsSync(sourcePath)) throw new Error(`Missing pinned WPT source: ${source.path}`);
    if (hash(readFileSync(sourcePath)) !== source.sha256) throw new Error(`WPT source hash mismatch: ${source.path}`);
  }
  const candidateSha = process.env.GITHUB_SHA ?? execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const lockBytes = readFileSync(path.join(root, 'bun.lock'));
  const fixtureBytes = readFileSync(path.join(root, 'docs/js-fidelity/differential-fixtures.json'));
  const wptBytes = readFileSync(path.join(root, 'docs/js-fidelity/wpt-selection.json'));
  const chromiumPath = path.resolve(process.env.CHROMIUM_PATH ?? '');
  if (!existsSync(chromiumPath)) throw new Error('CHROMIUM_PATH must point to the pinned Chrome for Testing executable');
  const chromeArchivePath = path.join(path.dirname(path.dirname(chromiumPath)), 'chrome-linux64.zip');
  if (!existsSync(chromeArchivePath)) throw new Error(`Pinned Chrome archive is missing: ${chromeArchivePath}`);
  const chromeArchiveSha = await shaFile(chromeArchivePath);
  if (chromeArchiveSha !== expectedChrome.archiveSha256) throw new Error(`Chrome archive hash mismatch: ${chromeArchiveSha}`);
  const wasmPath = path.join(root, 'dist/engine-wasm/quickjs.wasm');
  const wasmBytes = readFileSync(wasmPath);
  const wasmSha = hash(wasmBytes);
  if (wasmSha !== runtimeSha256) throw new Error(`Effective Aurora WASM hash mismatch: ${wasmSha}`);
  const executableStat = await (await import('node:fs/promises')).stat(chromiumPath);
  const fontDescription = execFileSync('fc-match', ['-f', '%{family}\t%{file}\n', 'sans-serif'], { encoding: 'utf8' }).trim().split('\t');
  const environment = {
    node: process.version, bun: (() => { try { return execFileSync('bun', ['--version'], { encoding: 'utf8' }).trim(); } catch { return null; } })(),
    platform: process.platform, arch: process.arch, baseUrl: options.baseUrl,
    viewport: { width: 640, height: 480, deviceScaleFactor: 1 }, zoom: 1, scroll: [0,0],
    media: { prefersReducedMotion: 'reduce', colorScheme: 'light' }, externalResources: false,
    font: { requested: 'sans-serif', resolvedFamily: fontDescription[0], path: fontDescription[1], sha256: hash(readFileSync(fontDescription[1])), layoutAssertionsDependOnFont: false },
    chromium: null,
  };
  const runtime = { layer: 'aurora-quickjs-page-guest', variant: 'RELEASE_SYNC', wrapperPackage: 'quickjs-emscripten@0.32.0', distributionPackage: '@jitl/quickjs-wasmfile-release-sync@0.32.0', artifactPath: 'dist/engine-wasm/quickjs.wasm', artifactSha256: wasmSha, artifactBytes: wasmBytes.byteLength, limits: { memoryBytes: 268435456, stackBytes: 1048576, interruptBudgetMs: 2000 } };
  const report = {
    schemaVersion: 2,
    execution: { status: 'INITIALIZING', runId: process.env.GITHUB_RUN_ID ?? 'local', candidateSha },
    corpus: { wptRepository: wptSelection.repository, wptRevision: wptSha, selectedSourceFiles: wptSelection.files.length, unmodifiedUpstreamCases: wptSelection.unmodifiedUpstreamCases, adaptedCaseSources: wptSelection.adaptedCaseSources },
    runtime,
    environment,
    provenance: { fixtureManifestSha256: hash(fixtureBytes), wptSelectionSha256: hash(wptBytes), lockfileSha256: hash(lockBytes), webApiSelectionSha256: hash(readFileSync(path.join(root, 'docs/js-fidelity/web-api-selection.json'))), normativeReferencesSha256: hash(readFileSync(path.join(root, 'docs/js-fidelity/web-api-normative-references.json'))), inventorySchemaVersion: inventory.schemaVersion },
    counts: { casesSelected: fixtures.cases.length, casesExecuted: 0, casesMeasured: 0, casesWithExecutionFailure: 0, casesWithFailure: 0, casesWithAuroraConformanceFailure: 0, casesWithChromiumNormativeDiscrepancy: 0, casesTimedOut: 0, casesUnsupported: 0, casesOmitted: 0, assertionsSelected: 0, assertionsExecuted: 0, assertionsPassed: 0, assertionsFailed: 0, chromiumAssertionsFailed: 0, exactAuroraChromiumAgreement: 0, assertionsOmitted: 0 },
    integrity: { status: 'PENDING', checks: [] },
    cases: [],
  };
  if (!report.counts.casesSelected || !fixtures.cases.some(spec => spec.assertions.length > 0)) throw new Error('Zero selected JS differential cases or assertions');
  let browser;
  try {
    browser = await pw.chromium.launch({ args: ['--no-sandbox', '--force-device-scale-factor=1', '--disable-features=PaintHolding'] });
    const browserVersion = await browser.connection.send('Browser.getVersion');
    if (browserVersion.product !== expectedChrome.product) throw new Error(`Expected ${expectedChrome.product}, got ${browserVersion.product}`);
    environment.chromium = { product: browserVersion.product, revision: browserVersion.revision, expectedChromeForTestingRevision: expectedChrome.revision, userAgent: browserVersion.userAgent, executable: chromiumPath, executableSha256: await shaFile(chromiumPath), executableMode: `0${(executableStat.mode & 0o777).toString(8).padStart(3,'0')}`, archiveUrl: `https://storage.googleapis.com/chrome-for-testing-public/${expectedChrome.product.slice('Chrome/'.length)}/linux64/chrome-linux64.zip`, archiveSha256: chromeArchiveSha };
    const auroraPage = await browser.newPage({ viewport: environment.viewport });
    const oraclePage = await browser.newPage({ viewport: environment.viewport });
    for (const page of [auroraPage, oraclePage]) await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'light' }] });
    await auroraPage.goto(`${options.baseUrl}/?vw=640&vh=480`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await auroraPage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
    await oraclePage.goto(`${options.baseUrl}/?oracle=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    const runtimeIdentityProbe = await auroraPage.evaluate(() => {
      const e=window.__ENGINE__;
      e.scriptRuntime.evalScript('globalThis.__js0cGuestIdentity = 92341');
      return { runtimeClass:e.scriptRuntime?.constructor?.name??null, runtimeCoreClass:e.scriptRuntime?.vm?.constructor?.name??null, guestValue:e.scriptRuntime?.evalScript('globalThis.__js0cGuestIdentity'), hostHasGuestGlobal:Object.hasOwn(window,'__js0cGuestIdentity'), processType:e.scriptRuntime?.evalScript('typeof process'), requireType:e.scriptRuntime?.evalScript('typeof require') };
    });
    report.runtime.identityProbe = runtimeIdentityProbe;
    if (!['_ScriptRuntime', 'ScriptRuntime'].includes(runtimeIdentityProbe.runtimeClass) || runtimeIdentityProbe.runtimeCoreClass !== 'QuickJSRuntime' || runtimeIdentityProbe.hostHasGuestGlobal || runtimeIdentityProbe.guestValue !== 92341 || runtimeIdentityProbe.processType !== 'undefined' || runtimeIdentityProbe.requireType !== 'undefined') throw new Error(`Aurora runtime identity integrity check failed: ${JSON.stringify(runtimeIdentityProbe)}`);
    const actualGuestAssertion = await evalGuest(auroraPage, `(()=>{const check=v=>{if(!v)throw new Error('intentional assertion failure')};try{check(false);return {missed:true}}catch(error){return {name:error.name,message:error.message,detected:error.message==='intentional assertion failure'}}})()`);
    const actualGuestException = await evalGuest(auroraPage, `(()=>{throw new TypeError('js0c1 deliberate unexpected exception')})()`);
    if (!actualGuestAssertion.ok || actualGuestAssertion.value?.detected !== true || actualGuestException.ok || !actualGuestException.diagnostic?.includes('js0c1 deliberate unexpected exception')) throw new Error('Actual QuickJS guest harness-integrity checks failed');
    report.integrity = { status: 'PASSED', checks: [
      { id: 'quickjs-guest-identity', status: 'PASSED', evidence: runtimeIdentityProbe },
      { id: 'guest-normal-assertion', status: 'PASSED', evidence: actualGuestAssertion.value },
      { id: 'guest-assertion-failure-detection', status: 'PASSED', evidence: actualGuestAssertion.value },
      { id: 'guest-unexpected-exception-detection', status: 'PASSED', evidence: actualGuestException.diagnostic },
      { id: 'host-guest-isolation', status: runtimeIdentityProbe.hostHasGuestGlobal ? 'FAILED' : 'PASSED', evidence: { hostHasGuestGlobal: runtimeIdentityProbe.hostHasGuestGlobal } },
    ] };

    for (const spec of fixtures.cases) {
      const virtualUrl = `${options.baseUrl}/js0c1/${spec.id}`;
      const auroraMount = await mountAurora(auroraPage, spec.fixtureHtml, virtualUrl);
      await oraclePage.goto(virtualUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await mountOracle(oraclePage, spec.fixtureHtml, options.baseUrl);
      let measured;
      if (spec.unsupportedPrerequisite) measured = { guest: { ok:true, value:{} }, native: { ok:true, value:{} }, guestErrors:[], nativeErrors:[], unsupportedReason:spec.unsupportedPrerequisite.reason };
      else if (spec.mode === 'pointer' || spec.mode === 'keyboard') measured = await runInputCase(spec, auroraPage, oraclePage, auroraMount, options.baseUrl);
      else if (spec.mode === 'network') measured = await runNetworkCase(spec, auroraPage, oraclePage);
      else {
        if (spec.setupSource) {
          const guestSetup = await evalGuest(auroraPage, spec.setupSource);
          const nativeSetup = await evalOracle(oraclePage, spec.setupSource);
          if (!guestSetup.ok || !nativeSetup.ok) throw new Error(`case setup failed (${spec.id}): Aurora=${guestSetup.diagnostic}, Chromium=${nativeSetup.diagnostic}`);
        }
        if (spec.mode === 'async') await Promise.all([auroraPage.evaluate(() => new Promise(resolve => setTimeout(resolve, 50))), oraclePage.evaluate(() => new Promise(resolve => setTimeout(resolve, 50)))]);
        const guest = await evalGuest(auroraPage, spec.probeSource);
        const native = await evalOracle(oraclePage, spec.probeSource);
        let asyncBoundaryMeasurements = null;
        if (spec.id === 'classic-microtask-lifecycle' && guest.ok && native.ok) {
          const afterGuestPendingJobPump = await evalGuest(auroraPage, spec.probeSource);
          const afterHostTaskBoundary = await Promise.all([
            (async () => { await auroraPage.evaluate(() => new Promise(resolve => setTimeout(resolve, 0))); return evalGuest(auroraPage, spec.probeSource); })(),
            (async () => { await oraclePage.evaluate(() => new Promise(resolve => setTimeout(resolve, 0))); return evalOracle(oraclePage, spec.probeSource); })(),
          ]);
          asyncBoundaryMeasurements = {
            auroraAtFirstProbe: guest.value,
            auroraAfterFirstProbePendingJobPump: afterGuestPendingJobPump.value,
            auroraAfterHostTaskBoundary: afterHostTaskBoundary[0].value,
            chromiumAtFirstProbe: native.value,
            chromiumAfterHostTaskBoundary: afterHostTaskBoundary[1].value,
          };
          guest.value.afterGuestPendingJobPumpHasMicrotask = afterGuestPendingJobPump.value?.hasMicrotask ?? null;
          guest.value.afterHostTaskBoundaryHasMicrotask = afterHostTaskBoundary[0].value?.hasMicrotask ?? null;
          native.value.afterHostTaskBoundaryHasMicrotask = afterHostTaskBoundary[1].value?.hasMicrotask ?? null;
        }
        const guestErrors = await auroraPage.evaluate(before => window.__ENGINE__.consoleEntries.slice(before).map(item => item.parts.join(' ')), auroraMount.before);
        measured = { guest, native, guestErrors, nativeErrors: await oraclePage.evaluate(() => window.__js0cErrors ?? []), asyncBoundaryMeasurements };
      }
      const guestMeasurement = measured.guest.value;
      const nativeMeasurement = measured.native.value;
      const timedOut = measured.timedOut === true;
      const error = timedOut ? `network completion exceeded 8000ms` : (!measured.guest.ok ? measured.guest.diagnostic : (!measured.native.ok ? `Chromium ${measured.native.diagnostic}` : null));
      const caseRecord = {
        id: spec.id, candidateSha, group: spec.group, mode: spec.mode,
        runtimeIdentity: { layer: runtime.layer, artifactSha256: runtime.artifactSha256 },
        chromiumIdentity: environment.chromium,
        fixtureSha256: hash(`${spec.fixtureHtml}\0${spec.setupSource ?? ''}\0${spec.probeSource}`),
        inventoryCapabilityIds: spec.inventoryCapabilityIds, sourceSurfaceIds: spec.sourceSurfaceIds,
        upstream: { kind: 'wpt-derived', repository: wptSelection.repository, revision: wptSha, caseId: spec.upstreamCaseId, path: wptSelection.files.find(item => item.caseId === spec.upstreamCaseId).path, sourceSha256: wptSelection.files.find(item => item.caseId === spec.upstreamCaseId).sha256, adaptation: wptSelection.files.find(item => item.caseId === spec.upstreamCaseId).adaptation },
        fixtureEnvironment: { url: virtualUrl, origin: new URL(virtualUrl).origin, viewport: environment.viewport, dpr: 1, zoom: 1, scroll: [0,0] },
        executionStatus: timedOut ? 'TIMED_OUT' : measured.unsupportedReason ? 'UNSUPPORTED' : error ? 'EXECUTION_FAILURE' : 'MEASURED',
        guestExecutionError: error, unsupportedReason: measured.unsupportedReason ?? null,
        guestDiagnostics: measured.guestErrors, chromiumDiagnostics: measured.nativeErrors,
        measurements: { aurora: guestMeasurement ?? null, chromium: nativeMeasurement ?? null },
        assertions: [],
      };
      if (measured.inputDiagnostics) caseRecord.inputDiagnostics = measured.inputDiagnostics;
      if (measured.resourceTiming) caseRecord.resourceTiming = measured.resourceTiming;
      if (measured.asyncBoundaryMeasurements) caseRecord.measurements.asyncBoundaryMeasurements = measured.asyncBoundaryMeasurements;
      if (spec.id === 'classic-microtask-lifecycle') {
        caseRecord.measurements.runtimeExceptionObserved = measured.guestErrors.some(text => text.includes('js0c lifecycle throw'));
        caseRecord.measurements.chromiumExceptionObserved = measured.nativeErrors.some(text => text.includes('js0c lifecycle throw'));
        caseRecord.asyncCompletionStatus = guestMeasurement?.hasMicrotask === true ? 'complete' : (error ? 'execution-failure' : 'incomplete');
        caseRecord.chromiumAsyncCompletionStatus = nativeMeasurement?.hasMicrotask === true ? 'complete' : 'incomplete';
      }
      for (const assertion of spec.assertions) {
        let guestValue = resolveGuestValue({ measurement: guestMeasurement, caseMode: spec.mode }, assertion);
        let chromiumValue = resolveGuestValue({ measurement: nativeMeasurement, caseMode: spec.mode }, assertion);
        if (assertion.valueKey === 'runtimeExceptionObserved' && spec.id === 'classic-microtask-lifecycle') {
          guestValue = caseRecord.measurements.runtimeExceptionObserved;
          chromiumValue = caseRecord.measurements.chromiumExceptionObserved;
        }
        if (assertion.valueKey === 'afterGuestPendingJobPumpHasMicrotask' && spec.id === 'classic-microtask-lifecycle') {
          guestValue = guestMeasurement?.afterGuestPendingJobPumpHasMicrotask ?? null;
          chromiumValue = nativeMeasurement?.afterHostTaskBoundaryHasMicrotask ?? null;
        }
        if (guestValue === undefined || chromiumValue === undefined) {
          if (caseRecord.executionStatus === 'MEASURED') {
            caseRecord.executionStatus = 'EXECUTION_FAILURE';
            caseRecord.guestExecutionError ??= `Missing measured value ${assertion.valueKey}`;
          }
        }
        const classified = classifyAssertion(assertion.expected, guestValue ?? null, chromiumValue ?? null, error);
        const measurementStatus = caseRecord.executionStatus !== 'MEASURED' ? caseRecord.executionStatus : (error || guestValue === undefined || chromiumValue === undefined ? 'EXECUTION_FAILURE' : 'MEASURED');
        caseRecord.assertions.push({ id: `${spec.id}.${assertion.id}`, candidateSha, fixtureSha256: caseRecord.fixtureSha256, runtimeIdentity: caseRecord.runtimeIdentity, chromiumIdentity: caseRecord.chromiumIdentity, upstream: caseRecord.upstream, reproductionCommand: `node scripts/js-differential-lab.mjs --wpt <pinned-wpt-checkout> --output <results.json>`, label: assertion.label, expected: assertion.expected, aurora: guestValue ?? null, chromium: chromiumValue ?? null, inventoryCapabilityIds: assertion.inventoryCapabilityIds ?? [], normativeReferences: assertion.normativeReferences, measurementStatus, assertionStatus: classified.assertionStatus, chromiumStatus: classified.chromiumStatus, oracleAgreement: classified.oracleAgreement, discrepancyCategory: classified.discrepancyCategory, executionError: error, evidenceKind: assertion.evidenceKind ?? 'direct-behavior' });
        report.counts.assertionsSelected++;
        if (measurementStatus === 'MEASURED') {
          report.counts.assertionsExecuted++;
          if (classified.assertionStatus === 'PASS') report.counts.assertionsPassed++; else report.counts.assertionsFailed++;
          if (classified.chromiumStatus === 'FAIL') report.counts.chromiumAssertionsFailed++;
        }
        if (measurementStatus === 'MEASURED' && classified.oracleAgreement) report.counts.exactAuroraChromiumAgreement++;
      }
      report.counts.casesExecuted++;
      if (caseRecord.executionStatus === 'MEASURED') {
        report.counts.casesMeasured++;
        if (caseRecord.assertions.some(item => item.measurementStatus === 'MEASURED' && item.assertionStatus === 'FAIL')) report.counts.casesWithAuroraConformanceFailure++;
        if (caseRecord.assertions.some(item => item.measurementStatus === 'MEASURED' && item.chromiumStatus === 'FAIL')) report.counts.casesWithChromiumNormativeDiscrepancy++;
      } else if (caseRecord.executionStatus === 'EXECUTION_FAILURE') {
        report.counts.casesWithExecutionFailure++;
        report.counts.casesWithFailure++;
      } else if (caseRecord.executionStatus === 'TIMED_OUT') report.counts.casesTimedOut++;
      else if (caseRecord.executionStatus === 'UNSUPPORTED') report.counts.casesUnsupported++;
      report.cases.push(caseRecord);
    }
    if (fixtures.cases.some(item => item.mode === 'network')) {
      const health = await fetch(`${options.baseUrl}/__js0c2__/health`);
      if (health.status !== 204) throw new Error('Deterministic JS-0C.2 fixture server is not enabled');
      const response = await fetch(`${options.baseUrl}/__js0c2__/observations`);
      if (!response.ok) throw new Error(`Fixture observation endpoint returned ${response.status}`);
      const observations = await response.json();
      const requiredSides = new Set(['aurora', 'chromium']);
      const observedSides = new Set(observations.map(item => item.side));
      if ([...requiredSides].some(side => !observedSides.has(side))) throw new Error('Local fixture server did not observe both runtime request paths');
      report.environment.networkFixtureServer = { endpoint: `${options.baseUrl}/__js0c2__`, healthStatus: health.status, observations };
    }
    report.execution.status = 'COMPLETED';
  } catch (error) {
    report.execution.status = 'HARNESS_FAILURE';
    report.execution.error = `${error.name}: ${error.message}`;
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close().catch(() => {});
    report.environment.chromium ??= { product: null, revision: null, expectedChromeForTestingRevision: expectedChrome.revision, executable: chromiumPath, archiveSha256: chromeArchiveSha };
    const reportPath = options.output;
    mkdirSync(path.dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  if (report.execution.status === 'COMPLETED') {
      try { validateLabReport(report, fixtures, wptSelection, normative); }
      catch (error) { report.execution.status = 'INVALID_REPORT'; report.execution.error = error.message; writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`); process.exitCode = 1; }
      const discrepancies = report.cases.flatMap(item => item.assertions.filter(assertion => assertion.discrepancyCategory !== 'NONE'));
      const outDir = path.dirname(reportPath);
      const exposure = {
        schemaVersion: 2, candidateSha, runtime: report.runtime, counts: { cases: report.cases.length, assertions: report.counts.assertionsExecuted, capabilityIdsObserved: new Set(report.cases.flatMap(item => item.assertions.flatMap(a => a.inventoryCapabilityIds))).size, sourceSurfacesMeasured: [...new Set(report.cases.flatMap(item => item.sourceSurfaceIds))] },
        members: [...new Set(report.cases.flatMap(item => item.assertions.flatMap(a => a.inventoryCapabilityIds)))].map(capabilityId => {
          const rows = report.cases.flatMap(item => item.assertions.filter(a => a.inventoryCapabilityIds.includes(capabilityId)).map(a => ({ assertionId: a.id, evidenceKind:a.evidenceKind, verdict: a.assertionStatus, expected: a.expected, aurora: a.aurora, chromium: a.chromium, category: a.discrepancyCategory })));
          const exposureRows = rows.filter(row => row.evidenceKind === 'availability' || row.evidenceKind === 'descriptor');
          const behaviorRows = rows.filter(row => !['availability','descriptor'].includes(row.evidenceKind));
          const inventoryMember = inventory.members.find(item => item.id === capabilityId);
          const exposureStatus = exposureRows.length === 0 ? 'not-measured' : exposureRows.every(row => equalJson(row.expected,row.aurora)) ? 'present' : exposureRows.every(row => row.aurora === null || row.aurora === 'undefined') ? 'absent' : 'mismatch';
          return { capabilityId, sourceImplementation: inventoryMember?.web?.implementation ?? 'unknown', exposure: { status: exposureStatus, assertionIds: exposureRows.map(row => row.assertionId) }, behavior: { status: behaviorRows.length === 0 ? 'not-measured' : (behaviorRows.every(row => row.verdict === 'PASS') ? 'selected-assertions-pass' : 'observed-failure'), passCount: behaviorRows.filter(row => row.verdict === 'PASS').length, failCount: behaviorRows.filter(row => row.verdict === 'FAIL').length, assertionIds: behaviorRows.map(row => row.assertionId) }, evidenceId: `JS0C2-${capabilityId}`, assertions: rows };
        }),
        unrepresentedRuntimeMemberCandidates: webSelection.groups.flatMap(group => (group.unrepresentedMemberCandidates ?? []).map(member => ({ member, sourceSurfaceIds: group.sourceSurfaceIds, status: 'runtime-probe-selected; source inventory row absent; JS-0A finding remains open' }))),
      };
      writeFileSync(path.join(outDir, 'guest-exposure-reconciliation.json'), `${JSON.stringify(exposure, null, 2)}\n`);
      writeFileSync(path.join(outDir, 'discrepancy-register.json'), `${JSON.stringify({ schemaVersion: 1, candidateSha, discrepancies, counts: { allAssertions: report.counts.assertionsExecuted, auroraFailures: report.counts.assertionsFailed, chromiumNormativeDifferences: report.counts.chromiumAssertionsFailed, discrepancyAssertions: discrepancies.length } }, null, 2)}\n`);
      writeFileSync(path.join(outDir, 'environment-manifest.json'), `${JSON.stringify({ schemaVersion: 1, candidateSha, execution: report.execution, runtime: report.runtime, environment: report.environment, corpus: report.corpus, provenance: report.provenance }, null, 2)}\n`);
      if (path.basename(reportPath) === 'results.json') validateArtifactSet(outDir, report);
      console.log(`JS0C2_DIFFERENTIAL ${JSON.stringify(report.counts)}`);
      console.log(`JS0C2_ENVIRONMENT ${JSON.stringify({ chromium: report.environment.chromium, wasmSha256: report.runtime.artifactSha256, wptRevision: report.corpus.wptRevision, candidateSha })}`);
      if (report.counts.assertionsFailed || report.counts.casesOmitted || report.counts.assertionsOmitted) process.exitCode = 1;
    }
  }
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await runLab();
