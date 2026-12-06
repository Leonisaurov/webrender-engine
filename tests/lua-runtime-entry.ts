import assert from 'node:assert/strict';
import { Document, Element, elementWithStyle } from '../src/engine/dom/nodes';
import { EngineEvent, dispatchEvent } from '../src/engine/events/events';
import { LuaScriptRuntime } from '../src/engine/lua/runtime';

const timers = new Map<number, { kind: string; callback: () => void; delay: number }>();
const errors: Array<{ error: unknown; source: string }> = [];
const logs: Array<{ parts: unknown[]; level: string }> = [];
let nextTimer = 1;
const engine: any = {
  viewport: { width: 800, height: 600 },
  invalidateGuard: 0,
  invalidateScopedDom() {},
  invalidate() {},
  requestPaint() {},
  reportError(error: unknown, source: string) { errors.push({ error, source }); },
  log(parts: unknown[], level: string) { logs.push({ parts, level }); },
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
};

const document = new Document();
const html = elementWithStyle('html');
const body = elementWithStyle('body');
const button = elementWithStyle('button');
button.id = 'go';
button.textContent = 'Ready';
document.documentElement = html;
document.body = body;
document.appendChild(html);
html.appendChild(body);
body.appendChild(button);
document._engine = engine;
engine.document = document;

const runtime = new LuaScriptRuntime(engine);
const source = `
  assert(type(document:getElementById("go")) == "userdata")
  local button = document:getElementById("go")
  assert(button == document:querySelector("#go"))
  assert(button.nodeType == 1)
  assert(document.children[1] == document.documentElement)
  button.textContent = "Listo"
  button.classList:add("active", "ready")
  local toggleProbe = document:createElement("div")
  assert(toggleProbe.classList:toggle("on"))
  assert(not toggleProbe.classList:toggle("on"))
  assert(toggleProbe.classList:toggle("on", true))
  assert(not toggleProbe.classList:toggle("on", false))
  button.style.color = "red"
  button.style:setProperty("background-color", "blue")
  assert(button.classList:contains("active"))
  assert(button.style:getPropertyValue("color") == "red")
  assert(button.style:getPropertyValue("background-color") == "blue")

  local proxy = setmetatable({}, { __index = { answer = 42 } })
  assert(proxy.answer == 42)
  assert(0 and "")
  local large = 9223372036854775807
  assert(large + 0 == 9223372036854775807)
  local a, b = (function() return 5, 9 end)()
  assert(a == 5 and b == 9)
  local co = coroutine.create(function() coroutine.yield("pause", 3); return "done" end)
  local ok1, y, n = coroutine.resume(co)
  local ok2, finished = coroutine.resume(co)
  assert(ok1 and y == "pause" and n == 3 and ok2 and finished == "done")
  assert(io == nil and os == nil and debug == nil and package == nil and load == nil)

  local clicks = 0
  button:addEventListener("click", function(event)
    clicks = clicks + 1
    button.textContent = "clicked"
    event:preventDefault()
  end, { once = true })
  local resizeCount = 0
  window:addEventListener("resize", function(event)
    resizeCount = resizeCount + 1
    assert(event.currentTarget == window)
  end)
  task.spawn(function()
    button.textContent = "task-start"
    task.wait(5)
    button.textContent = "task-done"
  end)
`;

assert.equal(runtime.execute(source, 'inline.lua'), true);
assert.equal(errors.length, 0, errors.map((e) => String(e.error)).join('\n'));
assert.equal(button.textContent, 'Listo');
assert.equal(button.classList.value, 'active ready');
assert.equal(button.style.getPropertyValue('color'), 'red');

const click1 = new EngineEvent('click', { cancelable: true });
dispatchEvent(button, click1);
assert.equal(click1.defaultPrevented, true);
assert.equal(button.textContent, 'clicked');
const click2 = new EngineEvent('click', { cancelable: true });
dispatchEvent(button, click2);
assert.equal(button.textContent, 'clicked');

runtime.dispatchWindowEvent(new EngineEvent('resize'));
assert.equal(errors.length, 0, errors.map((e) => String(e.error)).join('\n'));

const runNextTimer = () => {
  const first = timers.entries().next();
  assert.equal(first.done, false, 'expected a scheduled timer');
  const [id, record] = first.value;
  if (record.kind !== 'interval') timers.delete(id);
  record.callback();
};
runNextTimer(); // start task, then yield in task.wait
assert.equal(button.textContent, 'task-start');
runNextTimer(); // resume after task.wait
assert.equal(button.textContent, 'task-done');

assert.equal(runtime.execute('assert(io == nil); while true do end', 'loop.lua'), false);
assert.equal(errors.length, 1, 'instruction/time budget must stop a non-terminating Lua script');
assert.throws(() => runtime.hostToLua({ secret: true }), /unregistered host object/);

runtime.dispose();
assert.equal(timers.size, 0, 'dispose cancels runtime-owned timers');
assert.equal(runtime.execute('error("disposed")', 'after-dispose.lua'), false);
assert.equal(logs.length, 0);

console.log('Lua runtime: 12 assertions passed');
