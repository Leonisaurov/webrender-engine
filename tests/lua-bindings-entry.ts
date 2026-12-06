import assert from 'node:assert/strict';
import { Document, elementWithStyle } from '../src/engine/dom/nodes';
import { LuaScriptRuntime } from '../src/engine/lua/runtime';
import { EngineStorage } from '../src/engine/scripting/storage';
import { AURORA_WEB_IDL, type WebIDLTypeName } from '../src/engine/scripting/web-idl';
import { inheritedAttributes, inheritedOperations, WEB_API_IMPLEMENTATIONS } from '../src/engine/lua/bindings';

const interfacesByName = new Map(AURORA_WEB_IDL.map(iface => [iface.name, iface]));
const knownTypes = new Set<WebIDLTypeName>([
  'void', 'any', 'boolean', 'byte', 'unsigned short', 'unsigned long', 'long', 'double', 'Function',
  'DOMString', 'DOMString?', 'Node', 'Node?', 'Element', 'Element?', 'Document', 'DOMTokenList',
  'CSSStyleDeclaration', 'Storage', 'Event', 'Event?', 'EventListener?', 'EventListenerOptions?',
  'sequence<Node>', 'sequence<Element>',
]);
const declaredImplementations = new Set<string>();
assert.equal(interfacesByName.size, AURORA_WEB_IDL.length, 'interface names are unique');

for (const iface of AURORA_WEB_IDL) {
  const visited = new Set([iface.name]);
  let parentName = iface.inherits;
  while (parentName) {
    assert.ok(interfacesByName.has(parentName), `${iface.name} inherits unknown interface ${parentName}`);
    assert.ok(!visited.has(parentName), `${iface.name} has a cyclic inheritance chain`);
    visited.add(parentName);
    parentName = interfacesByName.get(parentName)?.inherits;
  }

  const memberNames = new Set<string>();
  for (const attribute of iface.attributes) {
    assert.ok(!memberNames.has(attribute.name), `${iface.name}.${attribute.name} is declared more than once`);
    memberNames.add(attribute.name);
    assert.ok(knownTypes.has(attribute.type), `${iface.name}.${attribute.name} has unknown type ${attribute.type}`);
    assert.equal(attribute.readonly, attribute.setter === undefined,
      `${iface.name}.${attribute.name} readonly flag matches its setter`);
    assert.ok(WEB_API_IMPLEMENTATIONS[attribute.getter], `missing getter implementation ${attribute.getter}`);
    declaredImplementations.add(attribute.getter);
    if (attribute.setter) {
      assert.ok(WEB_API_IMPLEMENTATIONS[attribute.setter], `missing setter implementation ${attribute.setter}`);
      declaredImplementations.add(attribute.setter);
    }
  }

  for (const operation of iface.operations) {
    assert.ok(!memberNames.has(operation.name), `${iface.name}.${operation.name} is declared more than once`);
    memberNames.add(operation.name);
    assert.ok(knownTypes.has(operation.returns), `${iface.name}.${operation.name} has unknown return type ${operation.returns}`);
    assert.ok(WEB_API_IMPLEMENTATIONS[operation.implementation],
      `missing operation implementation ${operation.implementation}`);
    declaredImplementations.add(operation.implementation);

    const argumentNames = new Set<string>();
    let optionalSeen = false;
    operation.arguments.forEach((argument, index) => {
      assert.ok(!argumentNames.has(argument.name), `${iface.name}.${operation.name} repeats argument ${argument.name}`);
      argumentNames.add(argument.name);
      assert.ok(knownTypes.has(argument.type), `${iface.name}.${operation.name}.${argument.name} has unknown type ${argument.type}`);
      assert.equal(typeof argument.optional, 'boolean', `${iface.name}.${operation.name}.${argument.name} records optionality`);
      if (argument.optional || argument.defaultValue !== undefined) optionalSeen = true;
      else assert.ok(!optionalSeen, `${iface.name}.${operation.name} has a required argument after an optional argument`);
      if (argument.variadic) assert.equal(index, operation.arguments.length - 1,
        `${iface.name}.${operation.name} has a non-final variadic argument`);
    });
  }

  assert.ok(inheritedAttributes(iface).size >= iface.attributes.length);
  assert.ok(inheritedOperations(iface).size >= iface.operations.length);
}

assert.deepEqual([...Object.keys(WEB_API_IMPLEMENTATIONS)].sort(), [...declaredImplementations].sort(),
  'each Lua binding implementation is declared once in AURORA_WEB_IDL');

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

console.log('Lua Web IDL integrity and DOM bindings: descriptors, node operations, attributes, and separated storage passed');
