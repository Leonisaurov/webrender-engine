import assert from 'node:assert/strict';
import { Document, elementWithStyle } from '../src/engine/dom/nodes';
import { LuaScriptRuntime } from '../src/engine/lua/runtime';
import { EngineStorage } from '../src/engine/scripting/storage';

const timers = new Map<number, () => void>();
const errors: unknown[] = [];
let nextTimer = 1;
const engineStorage = new EngineStorage('https://aurora.test/bindings.html');
const engine: any = {
  currentUrl: 'https://aurora.test/bindings.html',
  viewport: { width: 800, height: 600 },
  get localStorageArea() { return engineStorage.localStorageArea; },
  get sessionStorageArea() { return engineStorage.sessionStorageArea; },
  invalidateGuard: 0,
  invalidate() {},
  invalidateScopedDom() {},
  requestPaint() {},
  reportError(error: unknown) { errors.push(error); },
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
  scheduleRaf(callback: (timestamp: number) => void) {
    const id = nextTimer++;
    timers.set(id, () => callback(16));
    return id;
  },
  clearTimer(id: number) { timers.delete(id); },
  cancelRaf(id: number) { timers.delete(id); },
};

const document = new Document();
const html = elementWithStyle('html');
const body = elementWithStyle('body');
document.documentElement = html;
document.body = body;
document.appendChild(html);
html.appendChild(body);
document._engine = engine;
engine.document = document;

const runtime = await LuaScriptRuntime.create(engine);
const source = `
  local section = document:createElement("section")
  assert(not section:hasChildNodes())

  local first = document:createTextNode("before")
  local marker = document:createComment("marker")
  section:appendChild(first)
  section:appendChild(marker)
  document.body:appendChild(section)

  assert(section:hasChildNodes())
  assert(first.nodeType == 3 and first.nodeName == "#text")
  assert(marker.nodeType == 8)
  assert(section.firstChild == first)
  assert(first.nextSibling == marker)
  assert(marker.previousSibling == first)
  assert(first.parentNode == section)
  assert(document:createTextNode("fresh").textContent == "fresh")

  local inserted = document:createElement("em")
  section:insertBefore(inserted, first)
  assert(section.firstChild == inserted and inserted.nextSibling == first)
  local replacement = document:createElement("strong")
  section:replaceChild(replacement, inserted)
  assert(section.firstChild == replacement and inserted.parentNode == nil)
  assert(#document:getElementsByTagName("strong") == 1)
  replacement.className = "selected important"
  assert(#document:getElementsByClassName("selected") == 1)
  assert(#document:getElementsByClassName("selected important") == 1)

  local area = window.localStorage
  assert(area == localStorage and area ~= sessionStorage and sessionStorage == window.sessionStorage)
  assert(area.length == 0 and area:key(0) == nil and sessionStorage.length == 0)
  area:setItem("answer", 42)
  assert(area.length == 1 and area:key(0) == "answer")
  assert(area:getItem("answer") == "42" and sessionStorage:getItem("answer") == nil)
  sessionStorage:setItem("answer", "session")
  assert(sessionStorage:getItem("answer") == "session" and area:getItem("answer") == "42")
  area:setItem("second", "done")
  area:removeItem("answer")
  assert(area.length == 1 and area:getItem("answer") == nil and area:key(0) == "second")
  area:clear()
  assert(area.length == 0 and sessionStorage:getItem("answer") == "session")
  sessionStorage:clear()
  local tooLarge = string.rep("x", 5 * 1024 * 1024 + 1)
  assert(not pcall(function() area:setItem("too-large", tooLarge) end))
  assert(area.length == 0 and area:getItem("too-large") == nil)

  local flag = document:createElement("button")
  assert(flag:toggleAttribute("disabled"))
  assert(flag:hasAttribute("disabled"))
  assert(flag:toggleAttribute("disabled", true))
  assert(flag:hasAttribute("disabled"))
  assert(not flag:toggleAttribute("disabled", false))
  assert(not flag:hasAttribute("disabled"))
  assert(flag:toggleAttribute("disabled"))
  assert(flag:hasAttribute("disabled"))

  local dynamicScript = document:createElement("script")
  assert(dynamicScript.async)
  dynamicScript.async = false
  assert(not dynamicScript.async and not dynamicScript:hasAttribute("async"))
  dynamicScript.async = true
  assert(dynamicScript.async and dynamicScript:hasAttribute("async"))
`;

assert.equal(await runtime.execute(source, 'lua-bindings.lua'), true, errors.map(String).join('\n'));
assert.equal(errors.length, 0, errors.map(String).join('\n'));
runtime.dispose();
assert.equal(timers.size, 0);

console.log('Lua Web IDL DOM bindings: node operations, queries, attributes, and separated storage passed');
