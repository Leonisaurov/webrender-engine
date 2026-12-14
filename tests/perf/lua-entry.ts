import { Document, elementWithStyle } from '../../src/engine/dom/nodes';
import { EngineEvent, dispatchEvent } from '../../src/engine/events/events';
import { LuaScriptRuntime } from '../../src/engine/lua/runtime';

type Sample = { name: string; unit: string; values: number[]; operations: number };

const samples: Sample[] = [];
const timers = new Map<number, () => void>();
let nextTimer = 1;
let runtime: LuaScriptRuntime;

function engineFor(document: Document) {
  const engine: any = {
    document,
    viewport: { width: 1280, height: 720 },
    invalidateGuard: 0,
    invalidateScopedDom() {},
    invalidate() {},
    requestPaint() {},
    reportError(error: unknown, source: string) {
      throw new Error(`Lua benchmark failed in ${source}: ${String((error as Error)?.message ?? error)}`);
    },
    log() {},
    scheduleTimeout(callback: () => void) {
      const id = nextTimer++;
      timers.set(id, callback);
      return id;
    },
    scheduleInterval(callback: () => void) {
      const id = nextTimer++;
      timers.set(id, callback);
      return id;
    },
    scheduleRaf(callback: (time: number) => void) {
      const id = nextTimer++;
      timers.set(id, () => callback(16));
      return id;
    },
    clearTimer(id: number) { timers.delete(id); },
    cancelRaf(id: number) { timers.delete(id); },
  };
  document._engine = engine;
  return engine;
}

function createDocument() {
  const document = new Document();
  const html = elementWithStyle('html');
  const body = elementWithStyle('body');
  document.documentElement = html;
  document.body = body;
  document.appendChild(html);
  html.appendChild(body);
  for (let index = 0; index < 100; index++) {
    const item = elementWithStyle('div');
    item.id = `item-${index}`;
    item.classList.add('bench-item');
    body.appendChild(item);
  }
  return { document, body };
}

function measure(name: string, unit: string, operations: number, action: () => void, repeats = 7) {
  const values: number[] = [];
  action(); // warm up the path and keep initialization out of its timing.
  for (let index = 0; index < repeats; index++) {
    const start = performance.now();
    action();
    values.push(performance.now() - start);
  }
  samples.push({ name, unit, values, operations });
}

function assertLua(source: string, name: string) {
  if (!runtime.execute(source, name)) throw new Error(`Lua benchmark source failed: ${name}`);
}

function drainTimers() {
  let turns = 0;
  while (timers.size) {
    if (++turns > 10000) throw new Error('Lua benchmark task scheduler did not quiesce');
    const first = timers.entries().next();
    if (first.done) break;
    const [id, callback] = first.value;
    timers.delete(id);
    callback();
  }
}

const { document, body } = createDocument();
const engine = engineFor(document);
const initStart = performance.now();
runtime = await LuaScriptRuntime.create(engine);
const initializationMs = performance.now() - initStart;

assertLua('assert(_VERSION == "Lua 5.4")', 'version.lua');
measure('compile + execute arithmetic', 'ms/call', 1, () => {
  assertLua('local a, b = 0, 1; for i = 1, 1000 do a, b = b, a + b end; assert(a > 0)', 'arithmetic.lua');
});

const domWork = 250;
measure('DOM lookup + userdata property', 'ms/250 lookups', domWork, () => {
  assertLua(`local total = 0; for i = 0, ${domWork - 1} do
    local element = document:getElementById("item-" .. i % 100)
    assert(element ~= nil and element.classList:contains("bench-item"))
    total = total + element.nodeType
  end; assert(total == ${domWork})`, 'dom.lua');
});

const mutationCount = 50;
measure('DOM mutation + style invalidation hooks', 'ms/50 mutations', mutationCount, () => {
  assertLua(`local element = document:getElementById("item-0"); for i = 1, ${mutationCount} do
    element.textContent = tostring(i)
    element.style.color = i % 2 == 0 and "red" or "blue"
  end`, 'mutation.lua');
});

const button = elementWithStyle('button');
button.id = 'bench-button';
body.appendChild(button);
assertLua('local button = document:getElementById("bench-button"); button:addEventListener("bench", function(event) local x = event.type end)', 'events.lua');
const eventCount = 200;
measure('host → Lua event callback', 'ms/200 callbacks', eventCount, () => {
  for (let index = 0; index < eventCount; index++) dispatchEvent(button, new EngineEvent('bench'));
});

const coroutineCount = 20;
measure('spawn + resume yielded task', 'ms/20 tasks × 10 yields', coroutineCount, () => {
  for (let index = 0; index < coroutineCount; index++) {
    assertLua('task.spawn(function() for i = 1, 10 do task.wait(0) end end)', 'tasks.lua');
    drainTimers();
  }
});

const result = {
  title: 'Aurora Lua 5.4.9 Wasm microbenchmarks',
  note: 'Node process; mocked engine scheduler; in-memory Aurora Document; not a browser or Android benchmark.',
  initializationMs,
  samples,
};
runtime.dispose();

export { result };
