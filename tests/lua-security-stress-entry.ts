import assert from 'node:assert/strict';
import { Document, elementWithStyle } from '../src/engine/dom/nodes';
import { EngineEvent, dispatchEvent } from '../src/engine/events/events';
import { LuaScriptRuntime } from '../src/engine/lua/runtime';
import { PlatformMicrotaskQueue } from '../src/engine/scheduler';

const timers = new Map<number, { kind: string; callback: () => void; delay: number }>();
const platformQueue = new PlatformMicrotaskQueue();
const errors: Array<{ error: unknown; source: string }> = [];
const logs: unknown[] = [];
let nextTimer = 1;
const engine: any = {
  viewport: { width: 640, height: 480 },
  invalidateGuard: 0,
  invalidateScopedDom() {},
  invalidate() {},
  requestPaint() {},
  reportError(error: unknown, source: string) { errors.push({ error, source }); },
  log(parts: unknown[]) { logs.push(parts); },
  scheduleTimeout(callback: () => void, delay: number) {
    const id = nextTimer++;
    timers.set(id, { kind: 'timeout', callback, delay });
    return id;
  },
  scheduleInterval(callback: () => void, delay: number) {
    const id = nextTimer++;
    timers.set(id, { kind: 'interval', callback, delay });
    return id;
  },
  scheduleRaf(callback: (time: number) => void) {
    const id = nextTimer++;
    timers.set(id, { kind: 'raf', callback: () => callback(16), delay: 16 });
    return id;
  },
  clearTimer(id: number) { timers.delete(id); },
  cancelRaf(id: number) { timers.delete(id); },
  enqueuePlatformMicrotask(callback: () => void, owner: object, onDiscard?: () => void) {
    return platformQueue.enqueue(callback, { owner, onDiscard });
  },
  cancelPlatformMicrotasks(owner: object) { platformQueue.cancelOwner(owner); },
};

const document = new Document();
const html = elementWithStyle('html');
const body = elementWithStyle('body');
const button = elementWithStyle('button');
button.id = 'stress-target';
button.textContent = 'before';
document.documentElement = html;
document.body = body;
document.appendChild(html);
html.appendChild(body);
body.appendChild(button);
document._engine = engine;
engine.document = document;

const runtime = await LuaScriptRuntime.create(engine);

// Allocate enough short-lived strings/tables to trigger Lua's automatic GC
// while keeping one canonical DOM userdata reachable. This is stress coverage;
// it does not force a collection or prove finalizer scheduling.
assert.equal(await runtime.execute(`
  local target = document:getElementById("stress-target")
  __stress_keep = target
  for round = 1, 3 do
    for i = 1, 1500 do
      local garbage = { i, string.rep("g", 2048) }
    end
    assert(__stress_keep == document:getElementById("stress-target"))
    __stress_keep.textContent = "gc-round-" .. round
  end
  __stress_keep = nil
  for i = 1, 2500 do
    local garbage = string.rep("z", 2048)
  end
  local fresh = document:getElementById("stress-target")
  assert(fresh == document:querySelector("#stress-target"))
  fresh.textContent = "gc-stress-passed"
  assert(collectgarbage == nil)
`, 'gc-pressure.lua'), true, String(errors.at(-1)?.error ?? ''));
assert.equal(errors.length, 0, 'allocation pressure should leave the VM usable');
assert.equal(button.textContent, 'gc-stress-passed');

// A protected call must not swallow instruction exhaustion. Repeated failures
// must also leave later chunks runnable and must not leak stale quota state.
for (let attempt = 0; attempt < 6; attempt++) {
  const previousErrors = errors.length;
  assert.equal(await runtime.execute(
    'pcall(function() while true do end end)',
    `instruction-budget-${attempt}.lua`,
  ), false);
  assert.equal(errors.length, previousErrors + 1);
  assert.match(String(errors.at(-1)?.error), /instruction budget/i);
  assert.equal(await runtime.execute(
    'assert(6 * 7 == 42)',
    `after-budget-${attempt}.lua`,
  ), true);
}
assert.equal(errors.length, 6);

const workBudgetCases = [
  ['string.find backtracking', 'string.find(string.rep("a", 32), "^" .. string.rep("a*", 10) .. "b")'],
  ['string.match backtracking', 'string.match(string.rep("a", 32), "^" .. string.rep("a*", 10) .. "b")'],
  ['string.gsub backtracking', 'string.gsub(string.rep("a", 32), "^" .. string.rep("a*", 10) .. "b", "x")'],
  ['literal prefix search', 'string.find(string.rep("a", 200000) .. "c", string.rep("a", 10000) .. "b", 1, true)'],
] as const;

for (let index = 0; index < workBudgetCases.length; index++) {
  const [label, expression] = workBudgetCases[index]!;
  const flagName = `__string_budget_continued_${index}`;
  const previousErrors = errors.length;
  assert.equal(await runtime.execute(
    `_G.${flagName} = false; pcall(function() ${expression} end); _G.${flagName} = true`,
    `string-work-budget-${index}.lua`,
  ), false, `${label} must exhaust the shared work budget`);
  assert.equal(errors.length, previousErrors + 1, `${label} should report one error`);
  assert.match(String(errors.at(-1)?.error), /instruction budget exceeded/i, `${label} should report budget exhaustion`);
  assert.equal(await runtime.execute(
    `assert(_G.${flagName} == false)`,
    `string-work-budget-guard-${index}.lua`,
  ), true, `${label} must not continue after protected budget exhaustion`);
}

const fairnessTarget = elementWithStyle('div');
fairnessTarget.id = 'lua-scheduler-fairness';
body.appendChild(fairnessTarget);
const errorsBeforeFairness = errors.length;
let countWhenHostTimerRan = -1;
const hostTimerTurn = new Promise<void>((resolve) => {
  setTimeout(() => {
    countWhenHostTimerRan = Number(fairnessTarget.getAttribute('data-fairness-count') ?? 0);
    resolve();
  }, 0);
});
assert.equal(await runtime.execute(`
  local target = document:getElementById("lua-scheduler-fairness")
  local observer
  observer = MutationObserver(function()
    local count = tonumber(target:getAttribute("data-fairness-count")) or 0
    count = count + 1
    target:setAttribute("data-fairness-count", tostring(count))
    if count == 1200 then observer:disconnect() end
  end)
  observer:observe(target, { attributes = true })
  target:setAttribute("data-fairness-count", "0")
`, 'sustained-microtask-fairness.lua'), true,
'the Lua self-feeding observer should start successfully');
await hostTimerTurn;
assert.ok(countWhenHostTimerRan > 0 && countWhenHostTimerRan < 1200,
  `a host timer should run between bounded Lua queue drains (observed after ${countWhenHostTimerRan} callbacks)`);
const fairnessDeadline = performance.now() + 5000;
while (Number(fairnessTarget.getAttribute('data-fairness-count')) !== 1200
  && performance.now() < fairnessDeadline) {
  await new Promise((resolve) => setTimeout(resolve, 0));
}
assert.equal(Number(fairnessTarget.getAttribute('data-fairness-count')), 1200,
  'the self-feeding Lua observer should finish after yielding between queue drains');
assert.equal(errors.length, errorsBeforeFairness, `scheduler yielding should not report Lua callback errors: ${JSON.stringify(
  errors.slice(errorsBeforeFairness).map(({ error, source }) => ({ message: String(error), source })),
)}`);

// Queue a DOM listener, host timers, a frame callback, and a sleeping Lua task.
// Disposal is synchronous: it must cancel each pending timer without real
// sleeps, detach the listener, and prevent callbacks from mutating the DOM.
assert.equal(await runtime.execute(`
  local target = document:getElementById("stress-target")
  target:addEventListener("click", function()
    target.textContent = "listener-fired-after-dispose"
  end)
  setTimeout(function() target.textContent = "timeout-fired-after-dispose" end, 30000)
  setInterval(function() target.textContent = "interval-fired-after-dispose" end, 30000)
  requestAnimationFrame(function() target.textContent = "raf-fired-after-dispose" end)
  task.spawn(function()
    task.wait(30000)
    target.textContent = "task-fired-after-dispose"
  end)
`, 'pending-work.lua'), true, String(errors.at(-1)?.error ?? ''));
assert.ok(timers.size >= 4, 'test queued host callbacks and a coroutine timer');
const beforeDispose = button.textContent;
runtime.dispose();
platformQueue.dispose();
assert.equal(timers.size, 0, 'dispose synchronously cancels runtime-owned timers');
dispatchEvent(button, new EngineEvent('click'));
assert.equal(button.textContent, beforeDispose, 'disposed Lua listener cannot mutate the DOM');
assert.equal(await runtime.execute('error("disposed")', 'disposed.lua'), false);

console.log('Lua security stress: GC pressure, VM/string work quotas, sustained queue fairness, pcall enforcement, and deterministic teardown passed');
