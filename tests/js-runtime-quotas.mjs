import assert from 'node:assert/strict';
import pw from './cdp.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  await page.goto(`${BASE}/?vw=800&vh=600`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });

  const checks = await page.evaluate(async () => {
    const engine = window.__ENGINE__;
    const runtime = engine.scriptRuntime;
    const checks = [];
    const check = (name, ok, details = '') => checks.push({ name, ok: !!ok, details });
    const evalGuest = (source) => runtime.evalScript(source, 'js-runtime-quotas.js');
    const timerCount = () => runtime.timerEngineIds.size;
    const listenerCount = () => runtime.activeEventListenerCount;
    const countGuest = (source) => {
      const result = evalGuest(source);
      if (typeof result !== 'string') {
        const errors = engine.consoleEntries
          .filter(entry => entry.level === 'error')
          .slice(-5)
          .map(entry => entry.parts.map(String).join(' '));
        throw new Error(`Expected JSON from guest source: ${String(result)}; ${errors.join('\n')}; ${source.slice(0, 100)}`);
      }
      return JSON.parse(result);
    };

    const domStringPreflight = countGuest(`(() => {
      const maximum = 5 * 1024 * 1024;
      const exact = document.createElement('div');
      let exactAccepted = true;
      try { exact.textContent = 'x'.repeat(maximum); } catch { exactAccepted = false; }
      const exactLength = exact.firstChild?.data.length ?? 0;

      const target = document.createElement('div');
      const retained = document.createElement('i');
      target.appendChild(retained);
      const oversized = 'x'.repeat(maximum + 1);
      let creationRejected = false;
      try { document.createTextNode(oversized); }
      catch (error) { creationRejected = /5242880-byte host string limit/.test(error.message); }
      let innerHtmlRejected = false;
      try { target.innerHTML = oversized; }
      catch (error) { innerHtmlRejected = /5242880-byte host string limit/.test(error.message); }
      let attributeRejected = false;
      try { target.setAttribute('data-overflow', oversized); }
      catch (error) { attributeRejected = /5242880-byte host string limit/.test(error.message); }
      let styleRejected = false;
      try { target.style.cssText = oversized; }
      catch (error) { styleRejected = /5242880-byte host string limit/.test(error.message); }

      let coercions = 0;
      let aggregateRejected = false;
      try {
        target.append(
          { toString() { coercions++; return 'a'.repeat(3 * 1024 * 1024); } },
          { toString() { coercions++; return 'b'.repeat(3 * 1024 * 1024); } }
        );
      } catch (error) { aggregateRejected = /5242880-byte host string limit/.test(error.message); }

      const unicode = '🙂'.repeat(Math.floor(maximum / 4) + 1);
      let unicodeRejected = false;
      try { target.textContent = unicode; }
      catch (error) { unicodeRejected = /5242880-byte host string limit/.test(error.message); }
      const argumentTarget = document.createElement('div');
      let argumentCountRejected = false;
      try { argumentTarget.append(...Array(4097).fill('')); }
      catch (error) { argumentCountRejected = /4096-argument limit/.test(error.message); }
      return JSON.stringify({
        exactAccepted, exactLength, creationRejected, innerHtmlRejected,
        retainedChild: target.firstChild === retained,
        attributeRejected, attributeUnchanged: !target.hasAttribute('data-overflow'),
        styleRejected, styleUnchanged: target.style.cssText === '',
        aggregateRejected, coercions, childCount: target.childNodes.length,
        unicodeRejected, textUnchanged: target.firstChild === retained,
        argumentCountRejected, rejectedArgumentsDidNotMutate: argumentTarget.childNodes.length === 0
      });
    })()`);
    check('DOM input strings accept the exact UTF-8 cap and reject an oversized single value',
      domStringPreflight.exactAccepted && domStringPreflight.exactLength === 5 * 1024 * 1024 &&
      domStringPreflight.creationRejected && domStringPreflight.innerHtmlRejected && domStringPreflight.retainedChild);
    check('DOM input string rejection leaves attributes and styles unchanged',
      domStringPreflight.attributeRejected && domStringPreflight.attributeUnchanged &&
      domStringPreflight.styleRejected && domStringPreflight.styleUnchanged);
    check('variadic DOM strings share the byte quota and preserve node state',
      domStringPreflight.aggregateRejected && domStringPreflight.coercions === 2 &&
      domStringPreflight.childCount === 1 && domStringPreflight.unicodeRejected && domStringPreflight.textUnchanged);
    check('DOM variadic operations cap argument counts before mutation',
      domStringPreflight.argumentCountRejected && domStringPreflight.rejectedArgumentsDidNotMutate);

    const selectorDocument = engine.document;
    const selectorBody = selectorDocument.body;
    const selectorResultRoot = selectorDocument.createElement('div');
    selectorResultRoot.id = 'quota-selector-result-root';
    const selectorResultChildren = Array.from({ length: 4096 }, () => {
      const child = selectorDocument.createElement('i');
      child.className = 'quota-selector-result';
      child.parentNode = selectorResultRoot;
      return child;
    });
    selectorResultRoot.childNodes = selectorResultChildren;
    selectorBody.appendChild(selectorResultRoot);

    const exactResultBoundaryElementCount = selectorResultRoot.querySelectorAll(
      '.quota-selector-result', 4096, 65_536,
    ).length;
    const exactResultBoundaryDocumentCount = selectorDocument.querySelectorAll(
      '.quota-selector-result', 4096, 65_536,
    ).length;
    const originalExactBoundaryWrapNodeList = runtime.wrapNodeList;
    runtime.wrapNodeList = function(nodes) {
      const array = this.ctx.newArray();
      this.setPropD(array, 'length', this.ctx.newNumber(nodes.length));
      return array;
    };
    const exactNodeSequenceBoundary = countGuest(`(() => {
      const root = document.getElementById('quota-selector-result-root');
      return JSON.stringify({ childNodes: root.childNodes.length, children: root.children.length });
    })()`);
    runtime.wrapNodeList = originalExactBoundaryWrapNodeList;
    check('QuickJS childNodes and children snapshots accept exactly 4096 entries',
      exactNodeSequenceBoundary.childNodes === 4096 && exactNodeSequenceBoundary.children === 4096);

    const originalWrapNodeList = runtime.wrapNodeList;
    let selectorListWrapCalls = 0;
    runtime.wrapNodeList = function(nodes) {
      selectorListWrapCalls++;
      return originalWrapNodeList.call(runtime, nodes);
    };
    const exactBoundaryWrapCalls = selectorListWrapCalls;
    const overflowResult = selectorDocument.createElement('i');
    overflowResult.className = 'quota-selector-result';
    overflowResult.parentNode = selectorResultRoot;
    selectorResultRoot.childNodes.push(overflowResult);
    const resultLimitRejected = countGuest(`(() => {
      const rejected = operation => {
        try { operation(); return false; }
        catch (error) { return /4096-item sequence limit/.test(error.message); }
      };
      return JSON.stringify({
        element: rejected(() => document.getElementById('quota-selector-result-root')
          .querySelectorAll('.quota-selector-result')),
        document: rejected(() => document.querySelectorAll('.quota-selector-result')),
        tagName: rejected(() => document.getElementsByTagName('i')),
        className: rejected(() => document.getElementsByClassName('quota-selector-result'))
      });
    })()`);
    check('DOM result capacity accepts 4096 and QuickJS rejects 4097 before wrapping a partial list',
      exactResultBoundaryElementCount === 4096 && exactResultBoundaryDocumentCount === 4096 &&
      Object.values(resultLimitRejected).every(Boolean) && selectorListWrapCalls === exactBoundaryWrapCalls);
    runtime.wrapNodeList = originalWrapNodeList;

    const originalSequenceWrapNodeList = runtime.wrapNodeList;
    let nodeSequenceWrapCalls = 0;
    runtime.wrapNodeList = function(nodes) {
      nodeSequenceWrapCalls++;
      return originalSequenceWrapNodeList.call(runtime, nodes);
    };
    const nodeSequenceLimitResults = countGuest(`(() => {
      const root = document.getElementById('quota-selector-result-root');
      const rejected = operation => {
        try { operation(); return false; }
        catch (error) { return /4096-item sequence limit/.test(error.message); }
      };
      return JSON.stringify({
        childNodes: rejected(() => root.childNodes),
        children: rejected(() => root.children)
      });
    })()`);
    check('QuickJS rejects oversized childNodes and children snapshots before wrapping a partial list',
      Object.values(nodeSequenceLimitResults).every(Boolean) && nodeSequenceWrapCalls === 1);
    runtime.wrapNodeList = originalSequenceWrapNodeList;

    const exactSelectorLength = countGuest(`(() => {
      const selector = '#' + 'x'.repeat(4095);
      try { return JSON.stringify(document.getElementById('quota-selector-result-root').matches(selector) === false); }
      catch { return JSON.stringify(false); }
    })()`);
    const overlongSelectorResults = countGuest(`(() => {
      const selector = '#' + 'x'.repeat(4096);
      const root = document.getElementById('quota-selector-result-root');
      const operations = [
        () => document.querySelector(selector),
        () => document.querySelectorAll(selector),
        () => root.querySelector(selector),
        () => root.querySelectorAll(selector),
        () => root.matches(selector),
        () => root.closest(selector)
      ];
      return JSON.stringify(operations.map(operation => {
        try { operation(); return false; }
        catch (error) { return /4096-character selector limit/.test(error.message); }
      }));
    })()`);
    check('QuickJS selector inputs accept 4096 characters and reject longer input on all selector APIs',
      exactSelectorLength === true && overlongSelectorResults.length === 6 && overlongSelectorResults.every(Boolean));

    const siblingBudgetRoot = selectorDocument.createElement('div');
    siblingBudgetRoot.id = 'quota-selector-sibling-root';
    const budgetSiblings = Array.from({ length: 1500 }, () => {
      const child = selectorDocument.createElement('span');
      child.className = 'quota-selector-sibling';
      child.parentNode = siblingBudgetRoot;
      return child;
    });
    siblingBudgetRoot.childNodes = budgetSiblings;
    selectorBody.appendChild(siblingBudgetRoot);
    const deepBudgetRoot = selectorDocument.createElement('div');
    deepBudgetRoot.className = 'quota-selector-deep';
    deepBudgetRoot.id = 'quota-selector-deep-root';
    let deepBudgetLeaf = deepBudgetRoot;
    for (let index = 0; index < 1500; index++) {
      const child = selectorDocument.createElement('i');
      child.className = 'quota-selector-deep';
      child.parentNode = deepBudgetLeaf;
      deepBudgetLeaf.childNodes = [child];
      deepBudgetLeaf = child;
    }
    deepBudgetLeaf.id = 'quota-selector-deep-leaf';
    selectorBody.appendChild(deepBudgetRoot);
    const ordinaryDeepQueryCount = deepBudgetRoot.querySelectorAll('.quota-selector-deep', 4096, 65_536).length;
    const matcherBudgetResults = countGuest(`(() => {
      const rejected = operation => {
        try { operation(); return false; }
        catch (error) { return /1048576-work limit/.test(error.message); }
      };
      return JSON.stringify({
        siblingQuery: rejected(() => document.getElementById('quota-selector-sibling-root').querySelectorAll(
          ':nth-child(odd of .quota-selector-sibling)')),
        matches: rejected(() => document.getElementById('quota-selector-deep-root')
          .matches(':has(:has(.quota-selector-never))')),
        closest: rejected(() => document.getElementById('quota-selector-deep-leaf')
          .closest(':has(.quota-selector-never)'))
      });
    })()`);
    check('QuickJS selector matching shares a per-call work budget across nth, :has, matches and closest',
      matcherBudgetResults.siblingQuery && matcherBudgetResults.matches && matcherBudgetResults.closest &&
      ordinaryDeepQueryCount === 1500);

    // Start from a known per-runtime timer count even if the fixture page used timers.
    for (const id of [...runtime.timerEngineIds.keys()]) runtime.releaseTimer(id, true);
    const originalScheduleTimeout = engine.scheduleTimeout;
    const originalScheduleInterval = engine.scheduleInterval;
    const originalScheduleRaf = engine.scheduleRaf;
    const originalClearTimer = engine.clearTimer;
    const originalCancelRaf = engine.cancelRaf;
    const scheduleCalls = { timeout: 0, interval: 0, raf: 0 };
    engine.scheduleTimeout = function(...args) {
      scheduleCalls.timeout++;
      return originalScheduleTimeout.apply(engine, args);
    };
    engine.scheduleInterval = function(...args) {
      scheduleCalls.interval++;
      return originalScheduleInterval.apply(engine, args);
    };
    engine.scheduleRaf = function(...args) {
      scheduleCalls.raf++;
      return originalScheduleRaf.apply(engine, args);
    };

    evalGuest(`globalThis.__quotaTimerIds = [];
      for (let i = 0; i < 1024; i++) __quotaTimerIds.push(setInterval(() => {}, 60000));`);
    check('timer quota accepts 1024 combined timers', timerCount() === 1024 && runtime.timerHandles.size === 1024);
    const scheduledAtLimit = { ...scheduleCalls };
    const overflow = countGuest(`globalThis.__timerOverflow = [];
      for (const make of [() => setTimeout(() => {}, 0), () => setInterval(() => {}, 10), () => requestAnimationFrame(() => {})]) {
        try { make(); __timerOverflow.push(false); }
        catch (error) { __timerOverflow.push(/1024 active timers/.test(error.message)); }
      }
      JSON.stringify(__timerOverflow)`);
    check('all three timer APIs reject overflow with catchable errors', overflow.length === 3 && overflow.every(Boolean));
    check('timer overflow neither retains handles nor calls the host scheduler',
      timerCount() === 1024 && runtime.timerHandles.size === 1024 && runtime.timerArgs.size === 1024 &&
      JSON.stringify(scheduleCalls) === JSON.stringify(scheduledAtLimit));

    evalGuest('globalThis.__singleMicrotaskRan = false; queueMicrotask(() => { __singleMicrotaskRan = true; })');
    const singleMicrotaskHandle = [...runtime.pendingMicrotaskHandles.values()][0];
    check('queueMicrotask retains its callback while pending',
      runtime.pendingMicrotaskHandles.size === 1 && singleMicrotaskHandle?.alive === true);
    await Promise.resolve();
    check('queueMicrotask execution releases its callback handle',
      runtime.pendingMicrotaskHandles.size === 0 && singleMicrotaskHandle?.alive === false &&
      evalGuest('__singleMicrotaskRan') === true);

    const microtaskSlotsBeforeQuota = runtime.pendingMicrotaskHandles.size;
    const microtaskCallbacksToQueue = Math.max(0, 1024 - microtaskSlotsBeforeQuota);
    const microtaskOverflow = countGuest(`globalThis.__quotaMicrotaskCalls = 0;
      for (let i = 0; i < ${microtaskCallbacksToQueue}; i++) queueMicrotask(() => { __quotaMicrotaskCalls++; });
      let overflowCaught = false;
      try { queueMicrotask(() => {}); } catch (error) { overflowCaught = /1024 pending callbacks/.test(error.message); }
      JSON.stringify({ overflowCaught })`);
    check('queueMicrotask quota fills the remaining slots and rejects overflow without retaining a callback',
      microtaskOverflow.overflowCaught && runtime.pendingMicrotaskHandles.size === 1024);
    const microtaskDrainDeadline = performance.now() + 15_000;
    while (runtime.pendingMicrotaskHandles.size > 0 && performance.now() < microtaskDrainDeadline) {
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    const drainedMicrotaskCalls = evalGuest('__quotaMicrotaskCalls');
    check('draining queued microtasks releases every slot and executes each callback',
      runtime.pendingMicrotaskHandles.size === 0 && drainedMicrotaskCalls === microtaskCallbacksToQueue,
      JSON.stringify({ pendingHandles: runtime.pendingMicrotaskHandles.size, drainedMicrotaskCalls, expectedCalls: microtaskCallbacksToQueue }));

    const originalMutationOnError = runtime.onError;
    const mutationErrors = [];
    runtime.onError = (error, source) => mutationErrors.push({ message: String(error?.message ?? error), source });
    const perObserverMutationCount = countGuest(`(() => {
      const target = document.createElement('div');
      globalThis.__perObserver = new MutationObserver(() => {});
      __perObserver.observe(target, { attributes: true });
      for (let i = 0; i < 520; i++) target.setAttribute('data-per-observer', String(i));
      return JSON.stringify({ count: __perObserver.takeRecords().length });
    })()`);
    check('MutationObserver limits each pending queue to 512 records and reports overflow',
      perObserverMutationCount.count === 512 && mutationErrors.length === 1 &&
      mutationErrors[0].source === 'mutationobserver' && /512-record observer/.test(mutationErrors[0].message));

    const aggregateMutationCount = countGuest(`(() => {
      const target = document.createElement('div');
      globalThis.__aggregateObservers = Array.from({ length: 9 }, () => new MutationObserver(() => {}));
      for (const observer of __aggregateObservers) observer.observe(target, { attributes: true });
      for (let i = 0; i < 456; i++) target.setAttribute('data-aggregate', String(i));
      const total = __aggregateObservers.reduce((sum, observer) => sum + observer.takeRecords().length, 0);
      return JSON.stringify({ total });
    })()`);
    check('MutationObserver runtime budget caps queued records at 4096 and takeRecords releases capacity',
      aggregateMutationCount.total === 4096 && runtime.mutationRecordBudget.queuedRecords === 0 &&
      mutationErrors.length === 9 && mutationErrors.slice(1).every(error => error.source === 'mutationobserver' && /4096-record runtime queue/.test(error.message)));
    evalGuest('__perObserver.disconnect(); __aggregateObservers.forEach(observer => observer.disconnect());');
    runtime.onError = originalMutationOnError;

    const originalNewNumber = runtime.ctx.newNumber;
    let failMutationObserverId = true;
    runtime.ctx.newNumber = function(value) {
      if (failMutationObserverId) {
        failMutationObserverId = false;
        throw new Error('MutationObserver ID allocation failed');
      }
      return originalNewNumber.call(this, value);
    };
    const observerCountBeforeFailedCreate = runtime.mutationObserverHandles.size;
    const failedObserverCreate = countGuest(`(() => {
      let message = '';
      try { new MutationObserver(() => {}); } catch (error) { message = error.message; }
      return JSON.stringify({ message });
    })()`);
    runtime.ctx.newNumber = originalNewNumber;
    check('MutationObserver create failure rolls back core state and retained handles',
      failedObserverCreate.message === 'MutationObserver ID allocation failed' &&
      runtime.mutationObserverHandles.size === observerCountBeforeFailedCreate);
    evalGuest('globalThis.__rollbackObserver = new MutationObserver(() => {});');

    const observersBeforeFillingQuota = runtime.mutationObserverHandles.size;
    const remainingObserverSlots = 128 - observersBeforeFillingQuota;
    const observerQuotaResult = countGuest(`(() => {
      globalThis.__capObservers = Array.from({ length: ${remainingObserverSlots} }, () => new MutationObserver(() => {}));
      let overflowCaught = false;
      try { new MutationObserver(() => {}); } catch (error) { overflowCaught = /128 observers per runtime/.test(error.message); }
      return JSON.stringify({ created: __capObservers.length, overflowCaught });
    })()`);
    check('MutationObserver quota accepts 128 objects and rejects the 129th before retaining handles',
      observerQuotaResult.created === remainingObserverSlots && observerQuotaResult.overflowCaught &&
      runtime.mutationObserverHandles.size === 128);
    evalGuest('__capObservers.forEach(observer => observer.disconnect()); __rollbackObserver.disconnect();');
    const observerCountBeforeRecheck = runtime.mutationObserverHandles.size;
    const observerRecheck = countGuest(`(() => {
      let overflowCaught = false;
      try { new MutationObserver(() => {}); } catch (error) { overflowCaught = /128 observers per runtime/.test(error.message); }
      return JSON.stringify({ overflowCaught });
    })()`);
    check('MutationObserver disconnect preserves the created-object quota until dispose',
      observerRecheck.overflowCaught && observerCountBeforeRecheck === 128 && runtime.mutationObserverHandles.size === 128);

    evalGuest('clearInterval(__quotaTimerIds[0]); __quotaTimerIds[0] = setTimeout(() => {}, 60000)');
    check('clear frees a shared timer slot for a different timer API', timerCount() === 1024);
    evalGuest('for (const id of __quotaTimerIds) { clearInterval(id); clearTimeout(id); cancelAnimationFrame(id); }');
    check('clear and cancel release timer slots and references', timerCount() === 0 && runtime.timerHandles.size === 0 && runtime.timerArgs.size === 0);

    engine.scheduleTimeout = (...args) => originalScheduleTimeout.apply(engine, args);
    evalGuest('globalThis.__timeoutCalled = false; setTimeout((a, b) => { __timeoutCalled = a === 4 && b === 9; }, 0, 4, 9)');
    const hostTimeoutId = [...runtime.timerEngineIds.values()][0]?.engineId;
    const timeoutWasInHostRegistry = engine.timers.has(hostTimeoutId);
    const timeoutRetainedWhilePending = timerCount() === 1 && runtime.timerArgs.size === 1;
    await new Promise(resolve => window.setTimeout(resolve, 30));
    check('timeout is retained while scheduled', timeoutRetainedWhilePending);
    check('timeout firing releases its slot, args, callback, and host record',
      timerCount() === 0 && runtime.timerHandles.size === 0 && runtime.timerArgs.size === 0 &&
      evalGuest('__timeoutCalled') === true && timeoutWasInHostRegistry && !engine.timers.has(hostTimeoutId));

    engine.scheduleTimeout = () => { throw new Error('timeout setup failure'); };
    const timeoutSetupError = countGuest(`JSON.stringify((() => { let message = ''; try { setTimeout(() => {}, 0, { a: 1 }, { b: 2 }); }
      catch (error) { message = error.message; } return { message }; })())`);
    check('timeout scheduler failure is catchable and rolls back callback and args',
      timeoutSetupError.message === 'timeout setup failure' && timerCount() === 0 && runtime.timerHandles.size === 0 && runtime.timerArgs.size === 0);
    engine.scheduleInterval = () => { throw new Error('interval setup failure'); };
    const intervalSetupError = countGuest(`JSON.stringify((() => { let message = ''; try { setInterval(() => {}, 10, { a: 1 }); }
      catch (error) { message = error.message; } return { message }; })())`);
    check('interval scheduler failure rolls back callback and args',
      intervalSetupError.message === 'interval setup failure' && timerCount() === 0 && runtime.timerHandles.size === 0 && runtime.timerArgs.size === 0);

    let firedRaf = null;
    let cancelledRafIds = [];
    engine.scheduleRaf = (callback) => {
      engine.rafCallbacks.set(89002, callback);
      firedRaf = callback;
      return 89002;
    };
    engine.cancelRaf = (id) => { cancelledRafIds.push(id); };
    evalGuest('globalThis.__rafTimestamp = -1; requestAnimationFrame(ts => { __rafTimestamp = ts; })');
    check('rAF shares the timer count while pending', timerCount() === 1);
    engine.rafCallbacks.clear();
    firedRaf?.(37);
    check('rAF firing releases its slot, callback, and host record',
      timerCount() === 0 && runtime.timerHandles.size === 0 && runtime.timerArgs.size === 0 &&
      evalGuest('__rafTimestamp') === 37 && !cancelledRafIds.includes(89002));

    engine.scheduleRaf = () => { throw new Error('raf setup failure'); };
    const rafSetupError = countGuest(`JSON.stringify((() => { let message = ''; try { requestAnimationFrame(() => {}); }
      catch (error) { message = error.message; } return { message }; })())`);
    check('rAF scheduler failure rolls back its callback',
      rafSetupError.message === 'raf setup failure' && timerCount() === 0 && runtime.timerHandles.size === 0 && runtime.timerArgs.size === 0);

    // A one-shot scheduler may call the callback before returning its host id.
    const syncCancelledIds = [];
    engine.scheduleTimeout = (callback) => { callback(); return 78003; };
    engine.clearTimer = (id) => { syncCancelledIds.push(id); };
    evalGuest('globalThis.__syncTimeoutCalled = false; setTimeout(() => { __syncTimeoutCalled = true; }, 0)');
    check('synchronous timer firing does not leave a runtime or host record',
      timerCount() === 0 && runtime.timerHandles.size === 0 && evalGuest('__syncTimeoutCalled') === true && syncCancelledIds.includes(78003));

    engine.scheduleInterval = () => 78004;
    evalGuest('globalThis.__cancelThrowId = setInterval(() => {}, 10)');
    engine.clearTimer = () => { throw new Error('cancel failure'); };
    const cancelError = countGuest(`JSON.stringify((() => { let message = ''; try { clearInterval(__cancelThrowId); }
      catch (error) { message = error.message; } return { message }; })())`);
    check('host cancellation failure still releases timer slot and references',
      cancelError.message === 'cancel failure' && timerCount() === 0 && runtime.timerHandles.size === 0 && runtime.timerArgs.size === 0);

    engine.scheduleTimeout = originalScheduleTimeout;
    engine.scheduleInterval = originalScheduleInterval;
    engine.scheduleRaf = originalScheduleRaf;
    engine.clearTimer = originalClearTimer;
    engine.cancelRaf = originalCancelRaf;

    // A timer callback that exhausts the VM budget must not remain an active
    // interval and block the host again on its next tick.
    const originalTaskBudget = runtime.taskBudgetMs;
    const originalOnError = runtime.onError;
    let overBudgetCallback = null;
    const interruptedHostCancels = [];
    let overBudgetErrors = 0;
    engine.scheduleInterval = callback => { overBudgetCallback = callback; return 99005; };
    engine.clearTimer = id => { interruptedHostCancels.push(id); originalClearTimer.call(engine, id); };
    runtime.onError = () => { overBudgetErrors++; };
    runtime.taskBudgetMs = 30;
    evalGuest('globalThis.__overBudgetInterval = setInterval(() => { while (true) {} }, 1)');
    const capturedOverBudgetCallback = overBudgetCallback;
    capturedOverBudgetCallback?.();
    const overBudgetReleased = timerCount() === 0 && runtime.timerHandles.size === 0 && runtime.timerArgs.size === 0 &&
      interruptedHostCancels.includes(99005);
    capturedOverBudgetCallback?.();
    check('VM execution-budget interruption cancels the interval and releases retained handles',
      overBudgetReleased && overBudgetErrors === 1 && timerCount() === 0 && runtime.timerHandles.size === 0 && runtime.timerArgs.size === 0);

    let ordinaryErrorCallback = null;
    engine.scheduleInterval = callback => { ordinaryErrorCallback = callback; return 99006; };
    runtime.taskBudgetMs = originalTaskBudget;
    evalGuest('setInterval(() => { throw new Error("ordinary interval failure") }, 1)');
    const ordinaryErrorIntervalId = [...runtime.timerHandles.keys()][0];
    ordinaryErrorCallback?.();
    check('ordinary callback errors leave setInterval active', timerCount() === 1 && runtime.timerHandles.has(ordinaryErrorIntervalId) && overBudgetErrors === 2);
    runtime.releaseTimer(ordinaryErrorIntervalId, true);
    runtime.taskBudgetMs = originalTaskBudget;
    runtime.onError = originalOnError;
    engine.scheduleInterval = originalScheduleInterval;
    engine.clearTimer = originalClearTimer;

    // The shared listener limit includes DOM, window, MediaQueryList listeners and onchange.
    const baselineListeners = listenerCount();
    evalGuest(`globalThis.__quotaTarget = document.createElement('div');
      globalThis.__quotaMql = matchMedia('all');
      globalThis.__quotaMqlListener = () => {};
      __quotaMql.addEventListener('change', __quotaMqlListener);
      __quotaMql.onchange = () => {};
      globalThis.__quotaCallbacks = [];
      for (let i = 0; i < ${Math.max(0, 4096 - baselineListeners - 2)}; i++) {
        const callback = () => {};
        __quotaCallbacks.push(callback);
        if (i % 2 === 0) __quotaTarget.addEventListener('quota-dom-' + i, callback);
        else window.addEventListener('quota-window-' + i, callback);
      }`);
    check('combined DOM, window, and MQL registries reach 4096', listenerCount() === 4096);
    const dedupeAtLimit = countGuest(`__quotaTarget.addEventListener('quota-dom-0', __quotaCallbacks[0]);
      window.addEventListener('quota-window-1', __quotaCallbacks[1]);
      __quotaMql.addEventListener('change', __quotaMqlListener);
      JSON.stringify({ ok: true })`);
    check('duplicate DOM, window, and MQL listeners do not consume capacity', dedupeAtLimit.ok && listenerCount() === 4096);
    const listenerOverflow = countGuest(`JSON.stringify((() => { const rejected = [];
      for (const add of [
        () => __quotaTarget.addEventListener('quota-overflow-dom', () => {}),
        () => window.addEventListener('quota-overflow-window', () => {}),
        () => __quotaMql.addEventListener('change', () => {})
      ]) { try { add(); rejected.push(false); } catch (error) { rejected.push(/4096 active listeners/.test(error.message)); } }
      let onchangeRejected = false;
      const overflowMql = matchMedia('all');
      try { overflowMql.onchange = () => {}; } catch (error) { onchangeRejected = /4096 active listeners/.test(error.message); }
      return { rejected, onchangeRejected }; })())`);
    check('DOM, window, MQL and onchange all reject overflow',
      listenerOverflow.rejected.length === 3 && listenerOverflow.rejected.every(Boolean) && listenerOverflow.onchangeRejected,
      JSON.stringify(listenerOverflow));
    check('listener overflow does not retain registrations', listenerCount() === 4096);

    const replacementOnchange = countGuest(`JSON.stringify((() => { let replaced = false;
      try { __quotaMql.onchange = () => { __quotaReplacedOnchange = true; }; replaced = true; }
      catch (error) {}
      return { replaced }; })())`);
    check('replacing an already counted MQL onchange is allowed at capacity', replacementOnchange.replaced && listenerCount() === 4096);

    evalGuest(`const firstCallback = __quotaCallbacks[0];
      __quotaTarget.removeEventListener('quota-dom-0', firstCallback);
      __quotaTarget.addEventListener('quota-dom-reuse', () => {});`);
    check('removeEventListener frees a shared slot for DOM reuse', listenerCount() === 4096);

    evalGuest(`globalThis.__domOnceReused = false;
      __quotaTarget.removeEventListener('quota-dom-2', __quotaCallbacks[2]);
      __quotaTarget.addEventListener('quota-dom-once', () => {
        try { __quotaTarget.addEventListener('quota-dom-once-reuse', () => {}); __domOnceReused = true; } catch (error) {}
      }, { once: true });
      __quotaTarget.dispatchEvent(new Event('quota-dom-once'));`);
    check('DOM once frees a shared slot before invoking its callback', evalGuest('__domOnceReused') === true && listenerCount() === 4096);

    evalGuest(`window.__quotaOnceReused = false;
      window.removeEventListener('quota-window-1', __quotaCallbacks[1]);
      window.addEventListener('quota-once', () => {
        try { window.addEventListener('quota-once-reuse', () => {}); __quotaOnceReused = true; } catch (error) {}
      }, { once: true });
      window.dispatchEvent(new Event('quota-once'));`);
    check('once frees a shared slot before invoking its callback', evalGuest('__quotaOnceReused') === true && listenerCount() === 4096);

    evalGuest(`globalThis.__mqlOnceReused = false;
      window.removeEventListener('quota-window-3', __quotaCallbacks[3]);
      globalThis.__quotaOnceMql = matchMedia('(min-width: 900px)');
      __quotaOnceMql.addEventListener('change', () => {
        try { window.addEventListener('quota-mql-once-reuse', () => {}); __mqlOnceReused = true; } catch (error) {}
      }, { once: true });`);
    engine.setViewport(1000, 600);
    check('MQL once frees a shared slot before invoking its callback', evalGuest('__mqlOnceReused') === true && listenerCount() === 4096);

    evalGuest(`__quotaMql.removeEventListener('change', __quotaMqlListener);
      __quotaMql.onchange = null;
      __quotaMql.addEventListener('change', () => {});`);
    check('MQL remove and onchange clear release listener slots', listenerCount() === 4095);

    // A failed host DOM add must undo the internal registration and QuickJS handle.
    evalGuest('globalThis.__rollbackTarget = document.createElement("div")');
    const rollbackWrapper = runtime.ctx.getProp(runtime.ctx.global, '__rollbackTarget');
    const rollbackNode = runtime.nodeFromWrapper(rollbackWrapper);
    const originalNodeAdd = rollbackNode.addEventListener;
    const beforeFailedDomAdd = listenerCount();
    rollbackNode.addEventListener = () => { throw new Error('DOM add failure'); };
    evalGuest('__rollbackTarget.addEventListener("rollback-failure", () => {})');
    rollbackNode.addEventListener = originalNodeAdd;
    rollbackWrapper.dispose();
    check('failed DOM attachment rolls back its listener handle', listenerCount() === beforeFailedDomAdd);

    const originalHostFetch = globalThis.fetch;
    let synchronousHostFetchCalls = 0;
    globalThis.fetch = () => {
      synchronousHostFetchCalls++;
      throw new Error('synchronous host fetch failure');
    };
    evalGuest(`globalThis.__syncFetchFailure = '';
      fetch('/synchronous-fetch-failure').catch(error => { __syncFetchFailure = error.message; });`);
    await Promise.resolve();
    runtime.pumpJobs();
    check('synchronous host fetch failures reject and release their request slot',
      synchronousHostFetchCalls === 1 && runtime.fetchRequests.size === 0 &&
      evalGuest('__syncFetchFailure') === 'synchronous host fetch failure');

    const originalFetchResponseBudget = runtime.fetchResponseBudget.maxBytes;
    runtime.fetchResponseBudget.maxBytes = 8;
    const waitForHostCondition = async predicate => {
      for (let turn = 0; turn < 100 && !predicate(); turn++) {
        await new Promise(resolve => window.setTimeout(resolve, 0));
      }
      return predicate();
    };
    let finishAdmittedBody;
    let overflowBodyCancelled = false;
    globalThis.fetch = url => {
      if (String(url).endsWith('/aggregate-admitted')) {
        const body = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('ABCDEF'));
            finishAdmittedBody = () => controller.close();
          },
        });
        return Promise.resolve(new Response(body, { status: 200 }));
      }
      if (String(url).endsWith('/aggregate-overflow')) {
        const body = new ReadableStream({
          start(controller) { controller.enqueue(new TextEncoder().encode('123')); },
          cancel() { overflowBodyCancelled = true; },
        });
        return Promise.resolve(new Response(body, { status: 200 }));
      }
      throw new Error(`unexpected aggregate budget URL: ${url}`);
    };
    evalGuest(`globalThis.__aggregateFetchResult = '';
      globalThis.__aggregateFetchError = '';
      fetch('/aggregate-admitted').then(response => response.text())
        .then(value => { __aggregateFetchResult = value; }, error => { __aggregateFetchError = error.message; });`);
    const admittedBodyReserved = await waitForHostCondition(() => runtime.fetchResponseBudget.reservedBytes === 6);
    evalGuest(`fetch('/aggregate-overflow').then(() => { __aggregateFetchError = 'unexpected success'; },
      error => { __aggregateFetchError = error.message; });`);
    const aggregateOverflowSettled = await waitForHostCondition(() =>
      overflowBodyCancelled && runtime.fetchRequests.size === 1 && runtime.fetchResponseBudget.reservedBytes === 6 &&
      evalGuest('__aggregateFetchError.includes("agregado")') === true);
    finishAdmittedBody?.();
    const admittedBodySettled = await waitForHostCondition(() =>
      runtime.fetchRequests.size === 0 && runtime.fetchResponseBudget.reservedBytes === 0 &&
      evalGuest('__aggregateFetchResult') === 'ABCDEF');
    check('QuickJS fetch aggregate budget rejects an overflowing stream without partial delivery',
      admittedBodyReserved && aggregateOverflowSettled && overflowBodyCancelled && admittedBodySettled &&
      evalGuest('__aggregateFetchResult') === 'ABCDEF' && evalGuest('__aggregateFetchError.includes("agregado")') === true);

    let fallbackTextCalls = 0;
    let fallbackHostCalls = 0;
    let fallbackHostUrl = '';
    let fallbackBodyCancelled = false;
    globalThis.fetch = url => {
      fallbackHostCalls++;
      fallbackHostUrl = String(url);
      return Promise.resolve({
      url: fallbackHostUrl,
      status: 200,
      statusText: 'OK',
      ok: true,
      redirected: false,
      type: 'basic',
      headers: { get: () => null, entries: () => [] },
      body: { cancel: async () => { fallbackBodyCancelled = true; } },
      text: async () => { fallbackTextCalls++; return 'must not materialize'; },
      });
    };
    evalGuest(`globalThis.__fallbackBudgetError = '';
      fetch('/fallback-budget').catch(error => { __fallbackBudgetError = error.message; });`);
    const fallbackRejectedBeforeText = await waitForHostCondition(() =>
      runtime.fetchRequests.size === 0 && fallbackTextCalls === 0 && fallbackBodyCancelled &&
      runtime.fetchResponseBudget.reservedBytes === 0 &&
      evalGuest('__fallbackBudgetError.includes("agregado")') === true);
    const fallbackState = {
      requests: runtime.fetchRequests.size,
      engineUrl: engine.currentUrl,
      guestLocation: evalGuest('location.href'),
      fallbackHostCalls,
      fallbackHostUrl,
      fallbackTextCalls,
      fallbackBodyCancelled,
      reservedBytes: runtime.fetchResponseBudget.reservedBytes,
      message: evalGuest('__fallbackBudgetError'),
    };
    check('QuickJS no-reader fallback reserves the per-response maximum before text()',
      fallbackRejectedBeforeText && fallbackTextCalls === 0 && fallbackBodyCancelled &&
      runtime.fetchResponseBudget.reservedBytes === 0 &&
      evalGuest('__fallbackBudgetError.includes("agregado")') === true,
      JSON.stringify(fallbackState));

    let failBodyController;
    globalThis.fetch = () => Promise.resolve(new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('bad'));
        failBodyController = controller;
      },
    }), { status: 200 }));
    evalGuest(`globalThis.__failedBodyError = '';
      fetch('/failed-body').catch(error => { __failedBodyError = error.message; });`);
    const failedBodyReserved = await waitForHostCondition(() => runtime.fetchResponseBudget.reservedBytes === 3);
    failBodyController?.error(new Error('controlled response stream failure'));
    const failedBodyReleased = await waitForHostCondition(() =>
      runtime.fetchRequests.size === 0 && runtime.fetchResponseBudget.reservedBytes === 0);
    check('QuickJS response stream failure releases its partial aggregate reservation',
      failedBodyReserved && failedBodyReleased &&
      evalGuest('__failedBodyError.includes("controlled response stream failure")') === true);
    runtime.fetchResponseBudget.maxBytes = originalFetchResponseBudget;

    const pendingHostFetches = [];
    globalThis.fetch = (url, init) => new Promise(resolve => {
      pendingHostFetches.push({ url: String(url), signal: init?.signal, resolve });
    });
    evalGuest(`globalThis.__pendingFetchPromises = [];
      globalThis.__fetchQuotaError = '';
      globalThis.__lateFetchCallbacks = 0;
      for (let i = 0; i < 64; i++) {
        __pendingFetchPromises.push(fetch('/pending-fetch-' + i).then(
          () => { __lateFetchCallbacks++; }, () => { __lateFetchCallbacks++; }
        ));
      }
      fetch('/fetch-overflow').catch(error => { __fetchQuotaError = error.message; });`);
    await Promise.resolve();
    runtime.pumpJobs();
    check('QuickJS fetch accepts 64 requests and rejects the 65th before host fetch',
      pendingHostFetches.length === 64 && runtime.fetchRequests.size === 64 &&
      evalGuest('__fetchQuotaError.includes("64 pending requests per runtime")') === true);

    let disposeBodyController;
    const disposeBody = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('held'));
        disposeBodyController = controller;
      },
    });
    pendingHostFetches[0].signal?.addEventListener('abort', () => {
      try { disposeBodyController?.error(new Error('controlled fetch abort')); } catch { /* stream already closed */ }
    }, { once: true });
    pendingHostFetches[0].resolve(new Response(disposeBody, { status: 200 }));
    const reservedBodyBeforeDispose = await waitForHostCondition(() => runtime.fetchResponseBudget.reservedBytes === 4);

    const traversalRoot = selectorDocument.createElement('div');
    traversalRoot.id = 'quota-selector-traversal-root';
    traversalRoot.childNodes = Array(65_537).fill(selectorDocument.createTextNode('x'));
    selectorBody.appendChild(traversalRoot);
    const traversalLimitResults = countGuest(`(() => {
      const rejected = operation => {
        try { operation(); return false; }
        catch (error) { return /65536-node limit/.test(error.message); }
      };
      return JSON.stringify({
        element: rejected(() => document.getElementById('quota-selector-traversal-root')
          .querySelectorAll('.quota-selector-never')),
        document: rejected(() => document.querySelectorAll('.quota-selector-never')),
        idSearch: rejected(() => document.getElementById('quota-selector-no-id')),
        children: (() => {
          try {
            document.getElementById('quota-selector-traversal-root').children;
            return false;
          } catch (error) { return /65536-node traversal limit/.test(error.message); }
        })(),
        firstElementChild: (() => {
          try {
            document.getElementById('quota-selector-traversal-root').firstElementChild;
            return false;
          } catch (error) { return /65536-node traversal limit/.test(error.message); }
        })(),
        lastElementChild: (() => {
          try {
            document.getElementById('quota-selector-traversal-root').lastElementChild;
            return false;
          } catch (error) { return /65536-node traversal limit/.test(error.message); }
        })()
      });
    })()`);
    check('QuickJS DOM searches and children snapshots stop after 65536 visited nodes',
      Object.values(traversalLimitResults).every(Boolean));

    const originalCallFunction = runtime.callFunction;
    let postDisposeMicrotaskDispatches = 0;
    runtime.callFunction = function(...args) {
      postDisposeMicrotaskDispatches++;
      return originalCallFunction.apply(this, args);
    };
    evalGuest('queueMicrotask(() => { globalThis.__disposedMicrotaskRan = true; })');
    const pendingOnDispose = [...runtime.pendingMicrotaskHandles.values()][0];
    const qjsContext = runtime.ctx;
    const originalContextNewString = qjsContext.newString;
    const originalContextNewError = qjsContext.newError;
    let postDisposeContextAllocations = 0;
    qjsContext.newString = function(...args) {
      if (runtime.disposed) postDisposeContextAllocations++;
      return originalContextNewString.apply(this, args);
    };
    qjsContext.newError = function(...args) {
      if (runtime.disposed) postDisposeContextAllocations++;
      return originalContextNewError.apply(this, args);
    };
    const originalPumpJobs = runtime.pumpJobs;
    let postDisposeFetchPumps = 0;
    runtime.pumpJobs = function(...args) {
      if (runtime.disposed) postDisposeFetchPumps++;
      return originalPumpJobs.apply(this, args);
    };
    const internalOnceCount = listenerCount();
    runtime.dispose();
    check('dispose releases every timer and DOM/window/MQL listener record',
      runtime.timerEngineIds.size === 0 && runtime.timerHandles.size === 0 && runtime.timerArgs.size === 0 &&
      runtime.listenerHandles.size === 0 && runtime.windowListeners.size === 0 && runtime.mediaQueryLists.size === 0 &&
      runtime.mutationObserverHandles.size === 0 && runtime.mutationRecordBudget.queuedRecords === 0 && internalOnceCount > 0);
    check('dispose aborts and clears pending QuickJS fetch requests',
      runtime.fetchRequests.size === 0 && pendingHostFetches.length === 64 &&
      pendingHostFetches.every(request => request.signal?.aborted === true) &&
      reservedBodyBeforeDispose && runtime.fetchResponseBudget.reservedBytes === 0);
    await Promise.resolve();
    runtime.callFunction = originalCallFunction;
    check('dispose releases queued microtask handles and host reactions skip them',
      runtime.pendingMicrotaskHandles.size === 0 && pendingOnDispose?.alive === false && postDisposeMicrotaskDispatches === 0);

    let lateFetchBodyReads = 0;
    globalThis.fetch = originalHostFetch;
    for (const request of pendingHostFetches) {
      request.resolve({
        url: request.url,
        status: 200,
        statusText: 'OK',
        ok: true,
        redirected: false,
        type: 'basic',
        headers: { get: () => null, entries: () => [] },
        body: null,
        text: async () => { lateFetchBodyReads++; return 'late'; },
      });
    }
    await new Promise(resolve => setTimeout(resolve, 0));
    runtime.pumpJobs = originalPumpJobs;
    qjsContext.newString = originalContextNewString;
    qjsContext.newError = originalContextNewError;
    check('late QuickJS fetch responses after dispose skip body reads and VM entry',
      lateFetchBodyReads === 0 && postDisposeContextAllocations === 0 && postDisposeFetchPumps === 0 &&
      runtime.fetchRequests.size === 0);

    engine.scheduleTimeout = originalScheduleTimeout;
    engine.scheduleInterval = originalScheduleInterval;
    engine.scheduleRaf = originalScheduleRaf;
    engine.clearTimer = originalClearTimer;
    engine.cancelRaf = originalCancelRaf;
    return checks;
  });

  for (const item of checks) {
    console.log(`${item.ok ? 'PASS' : 'FAIL'} ${item.name}${item.details ? ` — ${item.details}` : ''}`);
  }
  assert.equal(checks.every(item => item.ok), true, `${checks.filter(item => !item.ok).map(item => item.name).join('\n')}`);
} finally {
  await browser.close();
}
