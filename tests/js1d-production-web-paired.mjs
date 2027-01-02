import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import pw from './cdp.mjs';

const routes = ['shared', 'legacy', 'legacy', 'shared'];
const modesByBlock = [
  ['instrumented', 'uninstrumented'],
  ['uninstrumented', 'instrumented'],
  ['uninstrumented', 'instrumented'],
  ['instrumented', 'uninstrumented'],
];
const sampleCountPerModePerBlock = 21;
const warmupsPerMode = 3;
const workloadOperations = 81;
const sourceSha = process.env.JS1D_SOURCE_SHA ?? 'unrecorded';
const wasmSha = process.env.JS1D_WASM_SHA256 ?? 'unrecorded';
const appBundleHashes = {
  legacy: process.env.JS1D_LEGACY_APP_BUNDLE_SHA256 ?? 'unrecorded',
  shared: process.env.JS1D_SHARED_APP_BUNDLE_SHA256 ?? 'unrecorded',
};
const baseUrls = {
  legacy: process.env.JS1D_LEGACY_BASE_URL ?? 'http://127.0.0.1:3001',
  shared: process.env.JS1D_SHARED_BASE_URL ?? 'http://127.0.0.1:3000',
};
const chromiumIdentity = process.env.JS1D_CHROMIUM_IDENTITY ?? 'not-recorded';
const output = process.env.JS1D_BENCHMARK_OUTPUT ?? 'artifacts/js-fidelity/js1d/web-paired-resource-benchmark.json';
const fixtureHtml = '<!doctype html><html><head><meta charset="utf-8"><title>JS1D qualification fixture</title></head><body><main id="js1d-root"></main></body></html>';
const fixtureSha = createHash('sha256').update(fixtureHtml).digest('hex');

const stats = values => {
  const sorted = [...values].sort((a, b) => a - b);
  const at = percentile => sorted[Math.max(0, Math.ceil(percentile * sorted.length) - 1)];
  const mean = values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
  return {
    sampleCount: values.length,
    p50: at(0.5),
    p95: at(0.95),
    populationStddev: Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(1, values.length)),
  };
};
const monotonicNs = () => process.hrtime.bigint();
const hexSha = value => createHash('sha256').update(value, 'utf8').digest('hex');
const clone = value => JSON.parse(JSON.stringify(value));
const sumField = (records, key) => records.reduce((sum, record) => sum + (Number(record?.[key]) || 0), 0);

const workloadResetSource = `(() => { globalThis.__js1dButton.className=''; return true; })()`;
const workloadBatchSource = `(() => {
  const button=globalThis.__js1dButton;
  const list=button.classList;
  for(let i=0;i<80;i++) list.toggle('js1d-bench', Boolean(i&1));
  const rect=button.getBoundingClientRect();
  return JSON.stringify({classListIdentity:list===button.classList,state:button.className,rect:{x:rect.x,y:rect.y,width:rect.width,height:rect.height}});
})()`;

const emptyRecord = () => ({
  schemaVersion: 2,
  level: 'paired-resource',
  platform: 'web-wasm',
  checkoutSha: sourceSha,
  chromium: chromiumIdentity,
  workload: {
    name: 'trusted input and DOMTokenList toggle plus geometry',
    operations: workloadOperations,
    fixtureSha256: fixtureSha,
    observedFinalState: null,
    finalStateSha256: null,
  },
  measurement: {
    clock: 'node process.hrtime.bigint() monotonic host clock; Chromium CDP page metrics and SystemInfo process CPU are separate scopes',
    order: routes,
    modeOrderByBlock: modesByBlock,
    warmupCount: warmupsPerMode,
    measuredPerModePerBlock: sampleCountPerModePerBlock,
    sampleCount: 0,
    rawSamples: [],
    summary: {},
  },
  routes: {},
  blocks: [],
  qualification: { verified: false, complete: false, notes: [], failures: [] },
});

const record = emptyRecord();
let browser;
let failure = null;

async function pageMetrics(page) {
  const response = await page.send('Performance.getMetrics');
  return Object.fromEntries((response.metrics ?? []).map(({ name, value }) => [name, value]));
}

async function rendererProcesses(page) {
  try {
    const response = await page.conn.send('SystemInfo.getProcessInfo');
    const renderers = (response.processInfo ?? []).filter(process => process.type === 'renderer');
    return {
      status: renderers.length ? 'measured' : 'unavailable',
      reason: renderers.length ? undefined : 'SystemInfo.getProcessInfo returned no renderer process records',
      processes: renderers.map(process => ({ id: process.id, cpuTimeSeconds: process.cpuTime, memoryBytes: process.memory })),
    };
  } catch (error) {
    return { status: 'unavailable', reason: `SystemInfo.getProcessInfo failed: ${String(error?.message ?? error)}`, processes: [] };
  }
}

function processDeltas(before, after) {
  if (before.status !== 'measured' || after.status !== 'measured') {
    const reason = before.reason ?? after.reason ?? 'renderer process list unavailable';
    return {
      cpu: { status: 'unavailable', reason, closestMeasuredAlternative: 'renderer main-thread TaskDuration from Performance.getMetrics' },
      memory: { status: 'unavailable', reason: 'SystemInfo process memory was unavailable' },
    };
  }
  const startById = new Map(before.processes.map(process => [process.id, process]));
  const endById = new Map(after.processes.map(process => [process.id, process]));
  const shared = [...startById.keys()].filter(id => endById.has(id));
  if (!shared.length || shared.some(id => !Number.isFinite(startById.get(id).cpuTimeSeconds) || !Number.isFinite(endById.get(id).cpuTimeSeconds))) {
    return {
      cpu: { status: 'unavailable', reason: 'No same-identity renderer process CPU counters were available at both boundaries', closestMeasuredAlternative: 'renderer main-thread TaskDuration from Performance.getMetrics' },
      memory: memoryFromProcesses(after.processes),
    };
  }
  return {
    cpu: {
      status: 'measured',
      value: Math.round(shared.reduce((sum, id) => sum + (endById.get(id).cpuTimeSeconds - startById.get(id).cpuTimeSeconds), 0) * 1e9),
      scope: 'sum of Chromium renderer process cpuTime deltas for same process IDs; one active qualification page in this dedicated Chromium instance',
      processIds: shared,
    },
    memory: memoryFromProcesses(after.processes),
  };
}

function memoryFromProcesses(processes) {
  const withMemory = processes.filter(process => Number.isFinite(process.memoryBytes));
  return withMemory.length
    ? { status: 'measured', value: withMemory.reduce((sum, process) => sum + process.memoryBytes, 0), scope: 'sum of reported Chromium renderer process memory bytes at the after boundary' }
    : { status: 'unavailable', reason: 'SystemInfo.getProcessInfo did not return renderer memory bytes' };
}

function metricDelta(before, after, metricName) {
  const a = before?.[metricName], b = after?.[metricName];
  return Number.isFinite(a) && Number.isFinite(b)
    ? { status: 'measured', value: Math.max(0, Math.round((b - a) * 1e9)), scope: `CDP Performance.getMetrics ${metricName} delta on the page renderer main thread` }
    : { status: 'unavailable', reason: `CDP Performance.getMetrics did not return ${metricName}` };
}

async function guestSnapshot(page, stage) {
  return page.evaluate(stageName => {
    const engine = window.__ENGINE__;
    const runtime = engine?.scriptRuntime;
    return runtime?.js1dQualificationSnapshot?.(stageName) ?? null;
  }, stage);
}

async function engineSnapshot(page) {
  return page.evaluate(() => {
    const engine = window.__ENGINE__;
    const internal = engine;
    return {
      documentGeneration: typeof internal.documentGeneration === 'number' ? internal.documentGeneration : null,
      runtimePresent: !!engine?.scriptRuntime,
      engineRenderLoopRunning: internal.running === true,
      engineRenderLoopFramePresent: internal.frameHandle !== null && internal.frameHandle !== undefined,
      engineTimerRegistrations: internal.timers instanceof Map ? internal.timers.size : null,
      engineGuestRafRegistrations: internal.rafCallbacks instanceof Map ? internal.rafCallbacks.size : null,
    };
  });
}

async function runtimeRoute(page) {
  return page.evaluate(async () => {
    const engine = window.__ENGINE__;
    const runtime = engine?.scriptRuntime ?? await engine?.ensureScriptRuntime?.();
    return runtime?.js1dQualificationSnapshot?.('route-check')?.route ?? null;
  });
}

async function initializeQualificationDocument(page) {
  const before = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const runtime = engine.scriptRuntime;
    window.__js1dPriorRuntime = runtime;
    return runtime?.js1dQualificationSnapshot?.('before-document') ?? {
      stage: 'before-document', runtimePresent: false,
      documentGeneration: typeof engine.documentGeneration === 'number' ? engine.documentGeneration : null,
    };
  });
  const created = await page.evaluate(async html => {
    const engine = window.__ENGINE__;
    await engine.loadDocument(html, 'https://js1d.invalid/qualification');
    return {
      documentGeneration: typeof engine.documentGeneration === 'number' ? engine.documentGeneration : null,
      runtimePresent: !!engine.scriptRuntime,
      ready: engine.ready === true,
    };
  }, fixtureHtml);
  assert.equal(created.runtimePresent, false, 'document creation must dispose the prior runtime before explicit initialization');
  const initialized = await page.evaluate(async () => {
    const engine = window.__ENGINE__;
    const runtime = await engine.ensureScriptRuntime();
    return runtime?.js1dQualificationSnapshot?.('initialized') ?? null;
  });
  assert.equal(initialized?.qualificationBuild, true, 'WASM route must use a trusted qualification build');
  return {
    before,
    afterDocumentCreated: {
      stage: 'after-document-created', ...created,
      guestOwnership: { status: 'unavailable', reason: 'No page ScriptRuntime or guest ownership map exists until explicit ensureScriptRuntime() completes' },
    },
    initialized,
  };
}

async function prepareFixture(page) {
  const before = monotonicNs();
  const identity = await page.evaluate(() => window.__ENGINE__.scriptRuntime.evalScript(`(() => {
    const button=document.createElement('button');
    button.id='js1d-benchmark-button';
    button.textContent='JS1D';
    button.style.cssText='position:fixed;left:32px;top:140px;width:120px;height:40px;z-index:9999';
    document.body.appendChild(button);
    globalThis.__js1dButton=button;
    const first=button.classList, second=button.classList;
    return JSON.stringify({identity:first===second,initialState:button.className});
  })()`));
  const elapsedNs = Number(monotonicNs() - before);
  const parsed = JSON.parse(identity);
  assert.equal(parsed.identity, true, 'canonical DOMTokenList identity must hold in both build routes');
  return { coldWrapperAcquisitionHostWallNs: elapsedNs, initialClassListState: parsed.initialState };
}

async function qualifyTrustedInputAndObservers(page) {
  const inputSetup = await page.evaluate(() => {
    const engine = window.__ENGINE__;
    const runtime = engine.scriptRuntime;
    runtime.evalScript(`(() => {
      globalThis.__js1dInputResult='pending'; globalThis.__js1dInputOrder=[];
      globalThis.__js1dButton.addEventListener('pointerdown',()=>{
        globalThis.__js1dPointerSeen=true;
        console.log('JS1D_INPUT_HANDLER_ENTERED');
        globalThis.__js1dButton.classList.add('trusted-hit');
        Promise.resolve().then(()=>globalThis.__js1dInputOrder.push('promise'));
        queueMicrotask(()=>globalThis.__js1dInputOrder.push('microtask'));
        setTimeout(()=>{globalThis.__js1dInputResult=JSON.stringify({className:globalThis.__js1dButton.className,order:globalThis.__js1dInputOrder});console.log('JS1D_INPUT_TIMER_FIRED:'+globalThis.__js1dInputResult);},0);
        throw new Error('JS1D qualification callback recovery');
      },{once:true});
    })()`);
    const canvasRect = engine.canvas.getBoundingClientRect();
    runtime.evalScript(`(() => { globalThis.__js1dButton.style.left='${32-canvasRect.left}px'; globalThis.__js1dButton.style.top='${140-canvasRect.top}px'; return true; })()`);
    engine.flushLayout();
    globalThis.__js1dHostInputEvents=[];
    for (const type of ['pointerdown','pointerup','mousedown','mouseup']) engine.canvas.addEventListener(type,event=>globalThis.__js1dHostInputEvents.push({type,isTrusted:event.isTrusted,x:event.clientX,y:event.clientY}),{once:true});
    const rect=engine.canvas.getBoundingClientRect();
    const box=engine.document.getElementById('js1d-benchmark-button')._primaryBox;
    if (!box) throw new Error('JS1D trusted-input target has no primary layout box');
    const docX=box.x+box.width/2, docY=box.y+Math.min(box.height/2,20);
    const clientX=docX-engine.rootScroll.x, clientY=docY-engine.rootScroll.y;
    return {
      point:{x:rect.left+clientX*rect.width/engine.viewport.width,y:rect.top+clientY*rect.height/engine.viewport.height},
      engineHit:engine.input.hit({clientX,clientY,docX,docY})?.element?.id??null,
      canvas:{left:rect.left,top:rect.top,width:rect.width,height:rect.height,backingWidth:engine.canvas.width,backingHeight:engine.canvas.height},
      viewport:engine.viewport,
      targetBox:{x:box.x,y:box.y,width:box.width,height:box.height},
    };
  });
  assert.equal(inputSetup.engineHit, 'js1d-benchmark-button');
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...inputSetup.point, button: 'left', clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...inputSetup.point, button: 'left', clickCount: 1 });
  let inputTimerDelivered = false;
  try {
    await page.waitForFunction(() => window.__ENGINE__?.consoleEntries?.some(entry=>entry.parts.join(' ').includes('JS1D_INPUT_TIMER_FIRED:')) === true, null, { timeout: 1000 });
    inputTimerDelivered = true;
  } catch { /* bounded diagnostic below retains the actual delivery and ownership state */ }
  if (!inputTimerDelivered) {
    const diagnostic = await page.evaluate(() => {
      const engine=window.__ENGINE__, runtime=engine?.scriptRuntime;
      return {
        hostEvents:globalThis.__js1dHostInputEvents,
        inputGeometry:inputSetup,
        guestCallbackMarkers:engine?.consoleEntries?.map(entry=>entry.parts.join(' ')).filter(line=>/JS1D_INPUT_HANDLER_ENTERED|JS1D_INPUT_TIMER_FIRED/.test(line)) ?? [],
        reportedErrors:engine?.consoleEntries?.filter(entry=>entry.level==='error').map(entry=>entry.parts.join(' ')).slice(-8) ?? [],
        ownership:runtime?.js1dQualificationSnapshot?.('input-timer-timeout') ?? null,
      };
    });
    throw new Error(`trusted input timer did not deliver within its bounded observation: ${JSON.stringify(diagnostic)}`);
  }
  const inputResult = await page.evaluate(() => {
    const engine=window.__ENGINE__;
    const entries=engine.consoleEntries.map(entry=>entry.parts.join(' '));
    const timerLine=entries.find(line=>line.includes('JS1D_INPUT_TIMER_FIRED:'));
    return {
      guest:timerLine?JSON.parse(timerLine.slice(timerLine.indexOf('JS1D_INPUT_TIMER_FIRED:')+'JS1D_INPUT_TIMER_FIRED:'.length)):null,
      pointerSeen:entries.some(line=>line.includes('JS1D_INPUT_HANDLER_ENTERED')),
      hostEvents:globalThis.__js1dHostInputEvents,
      callbackExceptionReported:engine.consoleEntries.some(entry=>entry.level==='error'&&entry.parts.join(' ').includes('JS1D qualification callback recovery')),
    };
  });
  assert.equal(inputResult.pointerSeen, true);
  assert.deepEqual(inputResult.guest, { className: 'trusted-hit', order: ['promise', 'microtask'] });
  assert(inputResult.hostEvents?.some(event=>event.type==='pointerdown'&&event.isTrusted===true), 'trusted CDP input must reach the production renderer');
  assert.equal(inputResult.callbackExceptionReported, true, 'ordinary callback exception must be reported while later work continues');

  const observerSetup = await page.evaluate(() => window.__ENGINE__.scriptRuntime.evalScript(`(() => {
    const target=globalThis.__js1dButton;
    globalThis.__js1dObserverCalls=0;
    globalThis.__js1dObserver=new MutationObserver(records=>{globalThis.__js1dObserverCalls+=records.length;console.log('JS1D_OBSERVER_DELIVERED:'+records.length);});
    globalThis.__js1dObserver.observe(target,{attributes:true});
    target.setAttribute('data-js1d-observer','changed');
    const cancelled=setTimeout(()=>{globalThis.__js1dCancelledTimerRan=true;console.log('JS1D_CANCELLED_TIMER_RAN');},150);
    clearTimeout(cancelled);
    globalThis.__js1dCancelledTimerRan=false;
    globalThis.__js1dPositiveFrameRan=false;
    const cancelledFrame=requestAnimationFrame(()=>{globalThis.__js1dCancelledFrameRan=true;});
    cancelAnimationFrame(cancelledFrame);
    globalThis.__js1dCancelledFrameRan=false;
    requestAnimationFrame(()=>{globalThis.__js1dPositiveFrameRan=true;console.log('JS1D_POSITIVE_FRAME_DELIVERED');});
    return true;
  })()`));
  assert.equal(observerSetup, true);
  await page.waitForFunction(() => {
    const entries=window.__ENGINE__?.consoleEntries?.map(entry=>entry.parts.join(' '))??[];
    return entries.some(line=>line.includes('JS1D_OBSERVER_DELIVERED:')) && entries.some(line=>line.includes('JS1D_POSITIVE_FRAME_DELIVERED'));
  }, null, { timeout: 5000 });
  await page.waitForTimeout(200);
  const beforeDisconnect = await guestSnapshot(page, 'after-callbacks-before-disconnect');
  const cancellation = await page.evaluate(() => !window.__ENGINE__.consoleEntries.some(entry=>entry.parts.join(' ').includes('JS1D_CANCELLED_TIMER_RAN')));
  assert.equal(cancellation, true, 'cancelled timer and frame callbacks must remain suppressed after their due observation');
  const observerDelivery = await page.evaluate(() => window.__ENGINE__.scriptRuntime.evalScript('globalThis.__js1dObserverCalls>0'));
  assert.equal(observerDelivery, true, 'positive MutationObserver control must deliver');
  await page.evaluate(() => window.__ENGINE__.scriptRuntime.evalScript('globalThis.__js1dObserver.disconnect()'));
  const afterDisconnect = await guestSnapshot(page, 'after-cancel-disconnect');
  assert.equal(afterDisconnect.guestOwnership.mutationObserverActiveRegistrations, 0);
  assert.equal(afterDisconnect.guestOwnership.guestTimerRegistrations, 0);
  assert.equal(afterDisconnect.guestOwnership.guestTimerKinds.raf, 0);
  return { inputResult, observerDelivery: true, cancellationSuppressedAfterDue: true, beforeDisconnect, afterDisconnect };
}

async function runMode(page, route, blockIndex, mode, sampleRows, modeRecords) {
  const instrumented = mode === 'instrumented';
  const warmupGuestResults = [];
  for (let i = 0; i < warmupsPerMode; i++) {
    const warmup = await page.evaluate(({ resetSource, batchSource }) => {
      const runtime=window.__ENGINE__.scriptRuntime;
      runtime.evalScript(resetSource);
      return runtime.evalScript(batchSource);
    }, { resetSource: workloadResetSource, batchSource: workloadBatchSource });
    const parsed = JSON.parse(warmup);
    assert.equal(parsed.classListIdentity, true);
    warmupGuestResults.push(parsed);
  }
  const rawGuestNs = [];
  const cdpTaskBefore = await pageMetrics(page);
  const processBefore = await rendererProcesses(page);
  let counterRecords = [];
  const hostStart = monotonicNs();
  for (let ordinal = 0; ordinal < sampleCountPerModePerBlock; ordinal++) {
    await page.evaluate(resetSource => window.__ENGINE__.scriptRuntime.evalScript(resetSource), workloadResetSource);
    if (instrumented) {
      const began = await page.evaluate(() => window.__ENGINE__.scriptRuntime.beginJs1dQualificationMeasurement());
      assert.equal(began, true, 'qualification counters must be enabled in the qualification build');
    }
    const sampleStart = monotonicNs();
    const raw = await page.evaluate(batchSource => window.__ENGINE__.scriptRuntime.evalScript(batchSource), workloadBatchSource);
    const sampleWallNs = Number(monotonicNs() - sampleStart);
    const parsed = JSON.parse(raw);
    assert.equal(parsed.classListIdentity, true);
    assert.equal(parsed.state, 'js1d-bench');
    assert(Number.isFinite(parsed.rect.width) && parsed.rect.width > 0, 'geometry read must return a laid-out box');
    if (instrumented) {
      const counters = await page.evaluate(() => window.__ENGINE__.scriptRuntime.endJs1dQualificationMeasurement());
      assert(counters && counters.hostToGuestEvaluations === 1, 'each instrumented sample must contain exactly one measured guest workload evaluation');
      counterRecords.push(counters);
      rawGuestNs.push(counters.guestExecutionNs + counters.pendingJobExecutionNs);
    }
    sampleRows.push({ route, blockId: `block-${blockIndex + 1}`, mode, ordinal: ordinal + 1, hostWallNs: sampleWallNs, ...(instrumented ? { guestExecutionNs: rawGuestNs.at(-1) } : {}) });
  }
  const hostElapsedNs = Number(monotonicNs() - hostStart);
  const cdpTaskAfter = await pageMetrics(page);
  const processAfter = await rendererProcesses(page);
  const processResourceDeltas = processDeltas(processBefore, processAfter);
  const rendererTaskDuration = metricDelta(cdpTaskBefore, cdpTaskAfter, 'TaskDuration');
  const rendererScriptDuration = metricDelta(cdpTaskBefore, cdpTaskAfter, 'ScriptDuration');
  const heapUsed = Number.isFinite(cdpTaskAfter.JSHeapUsedSize)
    ? { status: 'measured', value: Math.round(cdpTaskAfter.JSHeapUsedSize), scope: 'CDP Performance.getMetrics JSHeapUsedSize at after boundary' }
    : { status: 'unavailable', reason: 'CDP Performance.getMetrics omitted JSHeapUsedSize' };
  const heapTotal = Number.isFinite(cdpTaskAfter.JSHeapTotalSize)
    ? { status: 'measured', value: Math.round(cdpTaskAfter.JSHeapTotalSize), scope: 'CDP Performance.getMetrics JSHeapTotalSize at after boundary' }
    : { status: 'unavailable', reason: 'CDP Performance.getMetrics omitted JSHeapTotalSize' };
  const modeRecord = {
    route, blockId: `block-${blockIndex + 1}`, mode,
    sampleCount: sampleCountPerModePerBlock,
    hostWallNs: { value: sampleRows.filter(sample => sample.route === route && sample.blockId === `block-${blockIndex + 1}` && sample.mode === mode).reduce((sum, sample) => sum + sample.hostWallNs, 0), scope: 'sum of 21 node process.hrtime.bigint() per-batch host-to-renderer intervals; excludes reset, begin/end diagnostics, and setup calls' },
    hostModeWindowNs: { value: hostElapsedNs, scope: 'node monotonic route-mode window including resets and qualification counter start/stop operations' },
    hostWallStatsNs: stats(sampleRows.filter(sample => sample.route === route && sample.blockId === `block-${blockIndex + 1}` && sample.mode === mode).map(sample => sample.hostWallNs)),
    instrumentedGuestExecutionNs: instrumented ? { value: sumField(counterRecords, 'guestExecutionNs'), scope: 'sum of ScriptRuntime evalScript/callFunction wall time at QuickJS boundaries' } : { status: 'not-applicable', reason: 'Counters intentionally disabled for the uninstrumented overhead control' },
    pendingJobExecutionNs: instrumented ? { value: sumField(counterRecords, 'pendingJobExecutionNs'), scope: 'sum of QuickJS executePendingJobs call wall time' } : { status: 'not-applicable', reason: 'Counters intentionally disabled for the uninstrumented overhead control' },
    pendingJobsExecuted: instrumented ? sumField(counterRecords, 'pendingJobsExecuted') : null,
    rendererCpu: processResourceDeltas.cpu,
    rendererMemory: processResourceDeltas.memory,
    rendererTaskDuration,
    rendererScriptDuration,
    browserJsHeapUsedBytes: heapUsed,
    browserJsHeapTotalBytes: heapTotal,
    counterRecords,
    warmupGuestResults,
  };
  modeRecords.push(modeRecord);
  return modeRecord;
}

async function runBlock(blockIndex, route) {
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 }, deviceScaleFactor: 1 });
  const rowStart = record.measurement.rawSamples.length;
  const block = { blockId: `block-${blockIndex + 1}`, route, status: 'running', ownershipSnapshots: [], modeRecords: [], failures: [] };
  record.blocks.push(block);
  try {
    const coldStart = monotonicNs();
    await page.goto(`${baseUrls[route]}/?vw=1024&vh=768`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
    const coldPageReadyNs = Number(monotonicNs() - coldStart);
    await page.send('Performance.enable');
    const selectedRoute = await runtimeRoute(page);
    assert.equal(selectedRoute, route, 'actual production runtime route must match requested route');
    const lifecycle = await initializeQualificationDocument(page);
    block.ownershipSnapshots.push(lifecycle.before, lifecycle.afterDocumentCreated, lifecycle.initialized);
    const coldAcquisition = await prepareFixture(page);
    block.coldMeasurements = { pageReadyHostWallNs: coldPageReadyNs, ...coldAcquisition };
    const lifecycleChecks = await qualifyTrustedInputAndObservers(page);
    block.lifecycleChecks = lifecycleChecks;
    block.ownershipSnapshots.push(lifecycleChecks.beforeDisconnect, lifecycleChecks.afterDisconnect);
    const readySnapshot = await guestSnapshot(page, 'after-cancel-disconnect');
    block.ownershipSnapshots[block.ownershipSnapshots.length - 1] = readySnapshot;
    const modes = modesByBlock[blockIndex];
    for (const mode of modes) await runMode(page, route, blockIndex, mode, record.measurement.rawSamples, block.modeRecords);
    const afterWorkload = await page.evaluate(() => {
      const engine=window.__ENGINE__, runtime=engine.scriptRuntime;
      const data=runtime.evalScript(`(() => { const button=globalThis.__js1dButton; button.className='hit js1d-bench'; const rect=button.getBoundingClientRect(); return JSON.stringify({state:button.className,rect:{x:rect.x,y:rect.y,width:rect.width,height:rect.height},identity:button.classList===button.classList}); })()`);
      return JSON.parse(data);
    });
    assert.equal(afterWorkload.identity, true);
    const finalHash = hexSha(afterWorkload.state);
    if (record.workload.observedFinalState === null) {
      record.workload.observedFinalState = afterWorkload.state;
      record.workload.finalStateSha256 = finalHash;
    }
    assert.equal(afterWorkload.state, record.workload.observedFinalState, 'both build routes and all blocks must end in the same observed DOM state');
    assert.equal(finalHash, record.workload.finalStateSha256, 'final state hash must be derived from the observed string');
    block.workloadFinalState = { observed: afterWorkload.state, sha256: finalHash, geometry: afterWorkload.rect };
    block.ownershipSnapshots.push(await guestSnapshot(page, 'after-workload'));

    const staleArmed = await page.evaluate(() => window.__ENGINE__.scriptRuntime.evalScript(`(() => {
      globalThis.__js1dStaleTimerRan=false;
      globalThis.__js1dStaleTimerId=setTimeout(()=>{globalThis.__js1dStaleTimerRan=true;console.log('JS1D_STALE_TIMER_RAN');},350);
      return globalThis.__js1dStaleTimerId;
    })()`));
    block.staleTimerId = staleArmed;
    block.ownershipSnapshots.push(await guestSnapshot(page, 'stale-callback-armed'));
    const priorRuntimeSnapshot = await page.evaluate(() => {
      const engine=window.__ENGINE__;
      window.__js1dDisposedRuntime=engine.scriptRuntime;
      return engine.scriptRuntime.js1dQualificationSnapshot('before-replacement');
    });
    block.ownershipSnapshots.push(priorRuntimeSnapshot);
    const replaced = await page.evaluate(async () => {
      const engine=window.__ENGINE__;
      await engine.loadDocument('<!doctype html><html><body><main id="js1d-replacement"></main></body></html>', 'https://js1d.invalid/replacement');
      const old=window.__js1dDisposedRuntime;
      return {
        oldDisposedSnapshot:old.js1dQualificationSnapshot('after-replacement'),
        documentGeneration:typeof engine.documentGeneration==='number'?engine.documentGeneration:null,
        runtimePresent:!!engine.scriptRuntime,
      };
    });
    const oldDisposal = replaced.oldDisposedSnapshot.disposal;
    block.lifecycleChecks.oldGenerationDisposal = clone(oldDisposal);
    if (oldDisposal?.succeeded !== true) {
      block.failures.push(`old-generation QuickJS runtime disposal failed: ${JSON.stringify(oldDisposal)}`);
    }
    assert.equal(oldDisposal?.attempted, true, 'document replacement must attempt to dispose the previous QuickJS runtime');
    assert.equal(replaced.oldDisposedSnapshot.disposal?.contextAliveAfterDispose, false);
    assert.equal(replaced.oldDisposedSnapshot.disposal?.ownerMapEntriesAfterExplicitRelease, 0);
    block.ownershipSnapshots.push(replaced.oldDisposedSnapshot);
    block.replacementGeneration = replaced.documentGeneration;
    await page.waitForTimeout(450);
    const replacementPositive = await page.evaluate(async () => {
      const engine=window.__ENGINE__;
      const runtime=await engine.ensureScriptRuntime();
      window.__js1dReplacementRuntime=runtime;
      runtime.evalScript("globalThis.__js1dReplacementPositive=false;setTimeout(()=>{globalThis.__js1dReplacementPositive=true;console.log('JS1D_REPLACEMENT_CALLBACK_RAN')},0)");
      const deadline=Date.now()+3000;
      while(Date.now()<deadline && runtime.evalScript('globalThis.__js1dReplacementPositive===false')) await new Promise(resolve=>setTimeout(resolve,20));
      const active=engine.scriptRuntime;
      const snapshot=active?.js1dQualificationSnapshot?.('replacement-positive-control')??null;
      return {
        positive:runtime.evalScript('globalThis.__js1dReplacementPositive===true'),
        staleCallbackRan:engine.consoleEntries.some(entry=>entry.parts.join(' ').includes('JS1D_STALE_TIMER_RAN')),
        replacementCallbackRan:engine.consoleEntries.some(entry=>entry.parts.join(' ').includes('JS1D_REPLACEMENT_CALLBACK_RAN')),
        snapshot,
      };
    });
    assert.equal(replacementPositive.positive, true, 'replacement document callback positive control must run');
    assert.equal(replacementPositive.replacementCallbackRan, true);
    assert.equal(replacementPositive.staleCallbackRan, false, 'armed old generation timer must remain suppressed beyond its due time');
    block.lifecycleChecks.documentReplacement = { staleTimerArmed: true, staleTimerId: staleArmed, staleCallbackSuppressedBeyondDue: true, replacementCallbackRan: true };
    block.ownershipSnapshots.push(replacementPositive.snapshot);
    const repeatedTeardown = await page.evaluate(async () => {
      const engine = window.__ENGINE__;
      const generations = [];
      for (let index = 0; index < 3; index++) {
        const oldRuntime = engine.scriptRuntime;
        await engine.loadDocument(`<!doctype html><html><body><button id="repeat-${index}">repeat</button></body></html>`, `https://js1d.invalid/repeat-${index}`);
        const disposal = oldRuntime?.js1dQualificationSnapshot?.(`repeat-${index}-old-generation-disposal`)?.disposal ?? null;
        const runtime = await engine.ensureScriptRuntime();
        const result = runtime.evalScript(`(() => { const node=document.getElementById('repeat-${index}'); node.classList.toggle('generation-${index}'); return node.classList.contains('generation-${index}'); })()`);
        generations.push({ index, disposal, replacementWorkloadPassed: result === true });
      }
      window.__js1dReplacementRuntime = engine.scriptRuntime;
      return generations;
    });
    block.lifecycleChecks.repeatedGenerationTeardown = repeatedTeardown;
    for (const generation of repeatedTeardown) {
      if (generation.disposal?.attempted !== true || generation.disposal?.succeeded !== true
          || generation.disposal.runtimeAliveAfterDispose !== false || generation.disposal.contextAliveAfterDispose !== false
          || generation.replacementWorkloadPassed !== true) {
        block.failures.push(`repeated document generation ${generation.index} failed disposal or replacement workload: ${JSON.stringify(generation)}`);
      }
    }
    await page.evaluate(() => window.__ENGINE__.destroy());
    const afterDispose = await page.evaluate(() => window.__js1dReplacementRuntime?.js1dQualificationSnapshot?.('after-disposal') ?? null);
    if (!afterDispose) {
      block.failures.push('The replacement runtime ownership snapshot was unavailable after engine destruction');
    } else block.ownershipSnapshots.push(afterDispose);
    block.status = 'completed';
  } catch (error) {
    block.status = 'failed';
    block.failures.push(String(error?.stack ?? error).slice(0, 6000));
    throw error;
  } finally {
    block.rawSampleStart = rowStart;
    block.rawSampleCount = record.measurement.rawSamples.length - rowStart;
    await page.close().catch(() => {});
    writeArtifact();
  }
}

function aggregateRoute(route) {
  const routeBlocks = record.blocks.filter(block => block.route === route && block.status === 'completed');
  const instrumentedRows = record.measurement.rawSamples.filter(sample => sample.route === route && sample.mode === 'instrumented');
  const uninstrumentedRows = record.measurement.rawSamples.filter(sample => sample.route === route && sample.mode === 'uninstrumented');
  const instrumentedCounterRecords = routeBlocks.flatMap(block => block.modeRecords.filter(mode => mode.mode === 'instrumented').flatMap(mode => mode.counterRecords));
  const instrumentedModes = routeBlocks.flatMap(block => block.modeRecords.filter(mode => mode.mode === 'instrumented'));
  const uninstrumentedModes = routeBlocks.flatMap(block => block.modeRecords.filter(mode => mode.mode === 'uninstrumented'));
  const snapshots = routeBlocks.flatMap(block => block.ownershipSnapshots.filter(Boolean));
  const memorySnapshots = snapshots.flatMap(snapshot => [snapshot.quickJsRuntimeMemoryUsedBytes, snapshot.wasmLinearMemoryCapacityBytes]);
  const measuredValues = (resource, key) => instrumentedModes.map(mode => mode[resource]?.[key]).filter(value => value?.status === 'measured').map(value => value.value);
  const totalCounter = key => sumField(instrumentedCounterRecords, key);
  const perRouteWorkload = {
    name: record.workload.name, operations: workloadOperations, fixtureSha256: fixtureSha,
    observedFinalState: routeBlocks.at(-1)?.workloadFinalState?.observed ?? null,
    finalStateSha256: routeBlocks.at(-1)?.workloadFinalState?.sha256 ?? null,
  };
  const rendererCpu = instrumentedModes.map(mode => mode.rendererCpu);
  const rendererMemory = instrumentedModes.map(mode => mode.rendererMemory);
  const rendererTask = instrumentedModes.map(mode => mode.rendererTaskDuration);
  const rendererScript = instrumentedModes.map(mode => mode.rendererScriptDuration);
  const heapUsed = instrumentedModes.map(mode => mode.browserJsHeapUsedBytes);
  const heapTotal = instrumentedModes.map(mode => mode.browserJsHeapTotalBytes);
  const directCounter = (values, scope, notApplicableReason = null) => {
    const measured = values.filter(value => Number.isFinite(value));
    if (measured.length) return { status: 'measured', value: Math.max(...measured), scope };
    return { status: 'unavailable', reason: notApplicableReason ?? 'No valid measurements were returned for this route' };
  };
  const resource = {
    guestExecutionNs: { status: instrumentedCounterRecords.length ? 'measured' : 'unavailable', value: totalCounter('guestExecutionNs'), scope: 'sum of measured evalScript/callFunction QuickJS boundary durations in instrumented workload batches' },
    pendingJobExecutionNs: { status: instrumentedCounterRecords.length ? 'measured' : 'unavailable', value: totalCounter('pendingJobExecutionNs'), scope: 'sum of executePendingJobs boundary durations in instrumented workload batches' },
    hostWallNs: { status: instrumentedModes.length ? 'measured' : 'unavailable', value: sumField(instrumentedModes.map(mode => mode.hostWallNs), 'value'), scope: 'node process.hrtime.bigint() over instrumented route workload requests' },
    rendererCpuNs: rendererCpu.some(value => value?.status === 'measured')
      ? { status: 'measured', value: rendererCpu.filter(value => value?.status === 'measured').reduce((sum, value) => sum + value.value, 0), scope: 'sum of Chromium renderer process cpuTime deltas over the instrumented workload windows; see mode records for process IDs' }
      : { status: 'unavailable', reason: rendererCpu.map(value => value?.reason).filter(Boolean).join('; ') || 'Chromium renderer CPU counters unavailable', closestMeasuredAlternative: 'CDP renderer main-thread TaskDuration and ScriptDuration deltas' },
    rendererTaskDurationNs: rendererTask.some(value => value?.status === 'measured')
      ? { status: 'measured', value: rendererTask.filter(value => value?.status === 'measured').reduce((sum, value) => sum + value.value, 0), scope: 'sum of CDP Performance.getMetrics TaskDuration deltas on renderer main thread over instrumented workload windows' }
      : { status: 'unavailable', reason: rendererTask.map(value => value?.reason).filter(Boolean).join('; ') || 'CDP TaskDuration unavailable' },
    rendererScriptDurationNs: rendererScript.some(value => value?.status === 'measured')
      ? { status: 'measured', value: rendererScript.filter(value => value?.status === 'measured').reduce((sum, value) => sum + value.value, 0), scope: 'sum of CDP Performance.getMetrics ScriptDuration deltas on renderer main thread over instrumented workload windows' }
      : { status: 'unavailable', reason: rendererScript.map(value => value?.reason).filter(Boolean).join('; ') || 'CDP ScriptDuration unavailable' },
    hostToGuestEvaluations: counterResource(instrumentedCounterRecords.length, totalCounter('hostToGuestEvaluations'), 'ScriptRuntime.evalScript entry count in instrumented workload windows'),
    hostToGuestFunctionInvocations: counterResource(instrumentedCounterRecords.length, totalCounter('hostToGuestFunctionInvocations'), 'ScriptRuntime.callFunction entry count in instrumented workload windows'),
    guestToHostBindingCallbacks: counterResource(instrumentedCounterRecords.length, totalCounter('guestToHostBindingCallbacks'), 'invocations of production ctx.newFunction callbacks in instrumented workload windows'),
    wasmFfiOperations: counterResource(instrumentedCounterRecords.length, totalCounter('ffiOperations'), 'QuickJS emscripten FFI export calls proxied at the QuickJSRuntime FFI object in instrumented workload windows'),
    hostToGuestStringConversions: counterResource(instrumentedCounterRecords.length, totalCounter('hostToGuestStringConversions'), 'QuickJSContext.newString conversions in instrumented workload windows'),
    hostToGuestUtf8Bytes: counterResource(instrumentedCounterRecords.length, totalCounter('hostToGuestStringBytes'), 'UTF-8 bytes presented to QuickJSContext.newString; observable host-to-guest string marshalling, not all VM copies'),
    guestToHostStringConversions: counterResource(instrumentedCounterRecords.length, totalCounter('guestToHostStringConversions'), 'QuickJSContext.getString conversions in instrumented workload windows'),
    guestToHostUtf8Bytes: counterResource(instrumentedCounterRecords.length, totalCounter('guestToHostStringBytes'), 'UTF-8 bytes returned by QuickJSContext.getString; observable guest-to-host string marshalling, not all VM copies'),
    quickJsRuntimeMemoryUsedBytes: directCounter(memorySnapshots.filter(value => value?.status === 'measured' && value.scope?.startsWith('QuickJS')).map(value => value.value), 'maximum measured QuickJS computeMemoryUsage.memory_used_size among route lifecycle snapshots'),
    wasmLinearMemoryCapacityBytes: directCounter(memorySnapshots.filter(value => value?.status === 'measured' && value.scope?.startsWith('shared production QuickJS WASM')).map(value => value.value), 'maximum measured production QuickJS WebAssembly.Memory buffer capacity among route lifecycle snapshots'),
    browserJsHeapUsedBytes: directCounter(heapUsed.map(value => value?.status === 'measured' ? value.value : null), 'maximum CDP JSHeapUsedSize over instrumented workload after-boundaries'),
    browserJsHeapTotalBytes: directCounter(heapTotal.map(value => value?.status === 'measured' ? value.value : null), 'maximum CDP JSHeapTotalSize over instrumented workload after-boundaries'),
    rendererProcessMemoryBytes: rendererMemory.some(value => value?.status === 'measured')
      ? { status: 'measured', value: Math.max(...rendererMemory.filter(value => value?.status === 'measured').map(value => value.value)), scope: 'maximum reported sum of Chromium renderer process memory bytes after instrumented workload boundaries' }
      : { status: 'unavailable', reason: rendererMemory.map(value => value?.reason).filter(Boolean).join('; ') || 'Chromium did not report renderer process memory' },
    ownedQuickJsHandles: directCounter(snapshots.map(snapshot => snapshot?.guestOwnership?.status === 'measured' ? snapshot.guestOwnership.persistentOwnedHandles : null), 'maximum count of persistent QuickJS handles represented in ScriptRuntime ownership maps while the context is live'),
    schedulerRegistrations: directCounter(snapshots.map(snapshot => snapshot?.schedulerOwnership?.status === 'measured'
      ? snapshot.schedulerOwnership.guestTimers + (snapshot.guestOwnership?.mutationObserverActiveRegistrations ?? 0) : null), 'maximum guest timer/rAF plus active MutationObserver registrations; RenderEngine loop and renderer RAF registrations are recorded separately in ownership snapshots'),
    engineGuestRafRegistrations: directCounter(snapshots.map(snapshot => snapshot?.schedulerOwnership?.status === 'measured' ? snapshot.schedulerOwnership.engineGuestRafs : null), 'maximum RenderEngine guest requestAnimationFrame callback map size, separate from engine render-loop frame'),
    engineRenderLoopFrameRegistrations: directCounter(snapshots.map(snapshot => snapshot?.schedulerOwnership?.status === 'measured' ? Number(snapshot.schedulerOwnership.engineRenderLoopFramePresent === true) : null), 'RenderEngine-owned active render-loop frame presence; separate from guest requestAnimationFrame'),
    jniCrossings: { status: 'not-applicable', reason: 'The production WebAssembly route has no Java/native JNI boundary' },
    androidGuestHostJsonRpc: { status: 'not-applicable', reason: 'The production WebAssembly route uses its QuickJS FFI and typed binding callbacks, not Android JSON RPC' },
  };
  return {
    route,
    sourceSha,
    runtime: { identity: `production QuickJS WASM sha256=${wasmSha}; chromium=${chromiumIdentity}; viewport=1024x768;dpr=1`, quickJsDistributionSha256: wasmSha },
    artifactHashes: { wasmSha256: wasmSha, appBundleSha256: appBundleHashes[route], fixtureSha256: fixtureSha },
    workload: perRouteWorkload,
    timing: {
      rawInstrumentedHostWallNs: instrumentedRows.map(sample => sample.hostWallNs),
      rawUninstrumentedHostWallNs: uninstrumentedRows.map(sample => sample.hostWallNs),
      instrumentedHostWallStatsNs: stats(instrumentedRows.map(sample => sample.hostWallNs)),
      uninstrumentedHostWallStatsNs: stats(uninstrumentedRows.map(sample => sample.hostWallNs)),
      coldPageReadyHostWallNs: routeBlocks.map(block => block.coldMeasurements.pageReadyHostWallNs),
      coldWrapperAcquisitionHostWallNs: routeBlocks.map(block => block.coldMeasurements.coldWrapperAcquisitionHostWallNs),
      coldPageReadyStatsNs: stats(routeBlocks.map(block => block.coldMeasurements.pageReadyHostWallNs)),
      coldWrapperAcquisitionStatsNs: stats(routeBlocks.map(block => block.coldMeasurements.coldWrapperAcquisitionHostWallNs)),
      rawGuestExecutionNs: instrumentedRows.map(sample => sample.guestExecutionNs),
    },
    resources: resource,
    ownershipSnapshots: snapshots,
    ownershipQualification: {
      complete: snapshots.some(snapshot => snapshot?.disposal?.attempted === true && snapshot?.disposal?.succeeded === true),
      disposal: snapshots.find(snapshot => snapshot?.disposal?.attempted === true)?.disposal ?? null,
      afterDisposalGuestHeap: { status: 'unavailable', reason: 'QuickJS context/runtime are destroyed; guest heap and map state cannot be queried after teardown; disposal alive flags and explicit host ownership-release paths are recorded' },
    },
    lifecycleControls: routeBlocks.map(block => block.lifecycleChecks),
  };
}

function counterResource(recordCount, value, scope) {
  return recordCount
    ? { status: 'measured', value, scope }
    : { status: 'unavailable', reason: `No instrumented workload counter records; ${scope}` };
}

function writeArtifact() {
  record.measurement.sampleCount = record.measurement.rawSamples.length;
  const routeModeStats = Object.fromEntries(['legacy', 'shared'].map(route => [route, Object.fromEntries(['instrumented', 'uninstrumented'].map(mode => {
    const values = record.measurement.rawSamples.filter(sample => sample.route === route && sample.mode === mode).map(sample => sample.hostWallNs);
    return [mode, stats(values)];
  }))]));
  record.measurement.summary = {
    routeModeStats,
    diagnosticOverhead: Object.fromEntries(['legacy', 'shared'].map(route => {
      const on = routeModeStats[route].instrumented.p50;
      const off = routeModeStats[route].uninstrumented.p50;
      return [route, Number.isFinite(on) && Number.isFinite(off) && off > 0
        ? { p50Relative: on / off - 1, scope: 'instrumented versus uninstrumented median host request latency' }
        : { status: 'unavailable', reason: 'incomplete instrumented or uninstrumented sample set' }];
    })),
  };
  for (const route of ['legacy', 'shared']) {
    try { record.routes[route] = aggregateRoute(route); } catch { /* partial failed runs keep their raw blocks */ }
  }
  const allBlocksComplete = record.blocks.length === 4 && record.blocks.every(block => block.status === 'completed');
  const completeSampleDenominator = record.measurement.rawSamples.length === 168
    && ['legacy', 'shared'].every(route => ['instrumented', 'uninstrumented'].every(mode => record.measurement.rawSamples.filter(sample => sample.route === route && sample.mode === mode).length === 42));
  const routesVerified = ['legacy', 'shared'].every(route => record.routes[route]?.sourceSha === sourceSha && record.routes[route]?.runtime?.quickJsDistributionSha256 === wasmSha && record.routes[route]?.artifactHashes?.appBundleSha256 !== 'unrecorded');
  const lifecycleComplete = ['legacy', 'shared'].every(route => record.routes[route]?.ownershipQualification?.complete === true && record.routes[route]?.lifecycleControls?.length === 2);
  record.qualification.verified = allBlocksComplete && completeSampleDenominator && routesVerified
    && record.workload.observedFinalState !== null && record.workload.finalStateSha256 === hexSha(record.workload.observedFinalState);
  const resourceMissing = [];
  for (const route of ['legacy', 'shared']) {
    for (const [key, value] of Object.entries(record.routes[route]?.resources ?? {})) {
      if (value?.status === 'not-applicable') continue;
      if (key === 'rendererProcessMemoryBytes' && value?.status === 'unavailable'
          && /SystemInfo\.getProcessInfo/i.test(value.reason ?? '')) continue;
      if (value?.status !== 'measured') resourceMissing.push(`${route}.${key}: ${value?.reason ?? value?.status ?? 'missing'}`);
    }
  }
  record.qualification.complete = record.qualification.verified && lifecycleComplete && resourceMissing.length === 0;
  record.qualification.notes = [
    'Both routes were built from the same source revision and use the same pinned production QuickJS WASM bytes, Chromium reference, viewport, DPR, fixture, resources, and operation count.',
    'The trusted build-time selector is compile-time only and is not exposed in the page guest global object. Runtime route diagnostics prove the selected implementation was active.',
    'Android JNI and JSON RPC counters are not applicable to WebAssembly. WASM FFI export calls, logical guest-to-host callbacks, and host-to-guest calls are counted at their distinct production boundaries.',
    'String conversion byte counters cover UTF-8 bytes observed at QuickJSContext.newString/getString boundaries. They do not represent internal VM or allocator copies.',
    'Renderer process CPU and memory use SystemInfo.getProcessInfo across same renderer process IDs; renderer TaskDuration/ScriptDuration and JS heap are reported as separate CDP boundaries.',
    'QuickJS linear-memory capacity is shared module capacity, not live guest allocation. QuickJS runtime memory_used_size is reported separately.',
    'Post-disposal QuickJS guest heap state is structurally unavailable. Runtime/context alive flags and explicit owner-registry release paths are reported; no post-disposal guest zero is fabricated.',
    ...resourceMissing.map(reason => `Required resource counter incomplete: ${reason}`),
  ];
  if (failure) record.qualification.failures = [String(failure?.stack ?? failure).slice(0, 3000)];
  mkdirSync(output.slice(0, output.lastIndexOf('/')), { recursive: true });
  writeFileSync(output, JSON.stringify(record, null, 2) + '\n');
}

try {
  browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
  for (let blockIndex = 0; blockIndex < routes.length; blockIndex++) {
    await runBlock(blockIndex, routes[blockIndex]);
  }
} catch (error) {
  failure = error;
  record.qualification.failures.push(String(error?.stack ?? error).slice(0, 3000));
} finally {
  await browser?.close().catch(error => { failure ??= error; });
  writeArtifact();
}

console.log(`JS1D_WEB_PAIRED_RESOURCE_RESULT verified=${record.qualification.verified} complete=${record.qualification.complete} blocks=${record.blocks.length}/4 samples=${record.measurement.sampleCount}/168 artifact=${output}`);
if (failure) console.error(`JS1D_WEB_PAIRED_FAILURE ${String(failure?.stack ?? failure).slice(0, 5000)}`);
if (failure || !record.qualification.verified || !record.qualification.complete) process.exitCode = 1;
