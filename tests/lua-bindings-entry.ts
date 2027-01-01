import assert from 'node:assert/strict';
import {
  Document, DocumentFragment, DocumentType, elementWithStyle, MAX_DOM_CLONE_STRING_BYTES,
  MAX_DOM_EQUALITY_STRING_BYTES, MAX_DOM_NORMALIZE_TEXT_BYTES, MAX_DOM_TRAVERSAL_NODES,
} from '../src/engine/dom/nodes';
import '../src/engine/html/parser';
import { LuaScriptRuntime } from '../src/engine/lua/runtime';
import { registerLuaCanvasBackend } from '../src/engine/lua/canvas2d';
import { androidLuaCanvasBackend } from '../android/engine/page-canvas-registry';
import { EngineStorage } from '../src/engine/scripting/storage';
import { EngineSessionHistory } from '../src/engine/scripting/history';
import { EngineNavigator } from '../src/engine/scripting/navigator';
import { innerTextFor } from '../src/engine/layout/inner-text';
import { createMutationObserver, destroyMutationObserver, observeMutations, queueMutationRecord, takeMutationRecords } from '../src/engine/dom/mutation';
import { AURORA_WEB_IDL, type WebIDLTypeName } from '../src/engine/scripting/web-idl';
import {
  inheritedAttributes, inheritedOperations, LuaDOMStringMapFacade, LuaFormDataFacade,
  MAX_LUA_HOST_SEQUENCE_LENGTH, WEB_API_IMPLEMENTATIONS,
} from '../src/engine/lua/bindings';

const interfacesByName = new Map(AURORA_WEB_IDL.map(iface => [iface.name, iface]));
const knownTypes = new Set<WebIDLTypeName>([
  'void', 'any', 'boolean', 'byte', 'unsigned short', 'unsigned long', 'long', 'double', 'Function',
  'DOMString', 'DOMString?', 'Node', 'Node?', 'NodeOrDOMString', 'Element', 'Element?', 'Document', 'Document?', 'DocumentFragment', 'DOMTokenList',
  'DOMRectReadOnly', 'DOMStringMap', 'HTMLCanvasElement', 'CanvasRenderingContext2D?',
  'CSSStyleDeclaration', 'Storage', 'Location', 'URL', 'URLSearchParams', 'FormData', 'ValidityState', 'Performance', 'MediaQueryList', 'MediaQueryListEvent', 'EventTarget', 'EventTarget?', 'Event', 'Event?', 'EventListener?', 'EventListenerOptions?',
  'History', 'Navigator', 'PopStateEvent', 'HashChangeEvent',
  'MutationObserverOptions?', 'MutationRecord', 'sequence<EventTarget>', 'sequence<Node>', 'sequence<Element>', 'sequence<MutationRecord>',
  'sequence<DOMRectReadOnly>', 'sequence<DOMString>', 'sequence<sequence<DOMString>>',
]);
const argumentTypes = new Set<WebIDLTypeName>([
  'any', 'boolean', 'byte', 'unsigned short', 'unsigned long', 'long', 'double', 'Function',
  'DOMString', 'DOMString?', 'Node', 'Node?', 'NodeOrDOMString', 'Element', 'Element?', 'Event', 'Event?',
  'EventListener?', 'EventListenerOptions?', 'MutationObserverOptions?', 'sequence<Node>', 'sequence<Element>',
]);
const expectedParents: Record<string, string | undefined> = {
  EventTarget: undefined,
  Node: 'EventTarget',
  Document: 'Node',
  DocumentFragment: 'Node',
  DOMRectReadOnly: undefined,
  Element: 'Node',
  DOMStringMap: undefined,
  DOMTokenList: undefined,
  CSSStyleDeclaration: undefined,
  Storage: undefined,
  Event: undefined,
  MutationObserver: undefined,
  MutationRecord: undefined,
  Location: undefined,
  History: undefined,
  Navigator: undefined,
  PopStateEvent: 'Event',
  HashChangeEvent: 'Event',
  URL: undefined,
  URLSearchParams: undefined,
  FormData: undefined,
  ValidityState: undefined,
  Performance: undefined,
  Window: 'EventTarget',
  MediaQueryList: 'EventTarget',
  MediaQueryListEvent: 'Event',
  Console: undefined,
  HTMLCanvasElement: 'Element',
  CanvasRenderingContext2D: undefined,
};

const canvasElement = interfacesByName.get('HTMLCanvasElement')!;
const canvasContext = interfacesByName.get('CanvasRenderingContext2D')!;
assert.deepEqual(canvasElement.attributes.map(a => [a.name,a.type,a.readonly]), [
  ['width','any',false], ['height','any',false],
]);
assert.deepEqual(canvasElement.operations.map(o => [o.name,o.returns,o.arguments.map(a => [a.name,a.type,a.optional,a.variadic])]), [
  ['getContext','CanvasRenderingContext2D?',[['args','any',false,true]]],
]);
assert.deepEqual(canvasContext.attributes.map(a => [a.name,a.type,a.readonly]), [
  ['canvas','HTMLCanvasElement',true],
  ...['fillStyle','strokeStyle','font','textAlign','textBaseline','direction','lineWidth','lineCap','lineJoin','miterLimit',
      'lineDashOffset','globalAlpha','globalCompositeOperation','imageSmoothingEnabled','imageSmoothingQuality','shadowBlur',
      'shadowColor','shadowOffsetX','shadowOffsetY'].map(name => [name,'any',false]),
]);
assert.deepEqual(canvasContext.operations.map(o => [o.name,o.returns,o.arguments.map(a => [a.name,a.type,a.optional,a.variadic])]), [
  'fillRect','clearRect','strokeRect','beginPath','closePath','moveTo','lineTo','rect','arc','ellipse','arcTo',
  'quadraticCurveTo','bezierCurveTo','fill','stroke','clip','fillText','strokeText','save','restore','translate',
  'scale','rotate','transform','setTransform','resetTransform',
].map(name => [name,'void',[['args','any',false,true]]]));
const declaredImplementations = new Set<string>();
assert.equal(interfacesByName.size, AURORA_WEB_IDL.length, 'interface names are unique');
assert.deepEqual([...interfacesByName.keys()].sort(), Object.keys(expectedParents).sort(),
  'the tested interface set matches the pinned Lua contract');

for (const iface of AURORA_WEB_IDL) {
  assert.equal(iface.inherits, expectedParents[iface.name], `${iface.name} has its expected direct parent`);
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
    assert.equal(attribute.getter, `${iface.name}.${attribute.name}`,
      `${iface.name}.${attribute.name} uses its matching getter implementation`);
    assert.ok(WEB_API_IMPLEMENTATIONS[attribute.getter], `missing getter implementation ${attribute.getter}`);
    declaredImplementations.add(attribute.getter);
    if (attribute.setter) {
      assert.equal(attribute.setter, `${iface.name}.${attribute.name}`,
        `${iface.name}.${attribute.name} uses its matching setter implementation`);
      assert.ok(WEB_API_IMPLEMENTATIONS[attribute.setter], `missing setter implementation ${attribute.setter}`);
      declaredImplementations.add(attribute.setter);
    }
  }

  for (const operation of iface.operations) {
    assert.ok(!memberNames.has(operation.name), `${iface.name}.${operation.name} is declared more than once`);
    memberNames.add(operation.name);
    assert.ok(knownTypes.has(operation.returns), `${iface.name}.${operation.name} has unknown return type ${operation.returns}`);
    assert.equal(operation.implementation, `${iface.name}.${operation.name}`,
      `${iface.name}.${operation.name} uses its matching operation implementation`);
    assert.ok(WEB_API_IMPLEMENTATIONS[operation.implementation],
      `missing operation implementation ${operation.implementation}`);
    declaredImplementations.add(operation.implementation);

    const argumentNames = new Set<string>();
    let optionalSeen = false;
    operation.arguments.forEach((argument, index) => {
      assert.ok(!argumentNames.has(argument.name), `${iface.name}.${operation.name} repeats argument ${argument.name}`);
      argumentNames.add(argument.name);
      assert.ok(knownTypes.has(argument.type), `${iface.name}.${operation.name}.${argument.name} has unknown type ${argument.type}`);
      assert.ok(argumentTypes.has(argument.type),
        `${iface.name}.${operation.name}.${argument.name} has a supported Lua input conversion`);
      assert.equal(typeof argument.optional, 'boolean', `${iface.name}.${operation.name}.${argument.name} records optionality`);
      assert.equal(typeof argument.variadic, 'boolean', `${iface.name}.${operation.name}.${argument.name} records variadicity`);
      assert.equal(argument.defaultValue, undefined,
        `${iface.name}.${operation.name}.${argument.name} does not rely on unsupported default-value conversion`);
      if (argument.optional) optionalSeen = true;
      else assert.ok(!optionalSeen, `${iface.name}.${operation.name} has a required argument after an optional argument`);
      if (argument.variadic) {
        assert.equal(index, operation.arguments.length - 1, `${iface.name}.${operation.name} has a non-final variadic argument`);
        assert.equal(argument.optional, false, `${iface.name}.${operation.name} has an optional variadic argument`);
      }
    });
  }

  const chain: typeof AURORA_WEB_IDL[number][] = [];
  let current: typeof iface | undefined = iface;
  while (current) {
    chain.unshift(current);
    current = current.inherits ? interfacesByName.get(current.inherits) : undefined;
  }
  const expectedAttributes = new Map<string, typeof iface.attributes[number]>();
  const expectedOperations = new Map<string, typeof iface.operations[number]>();
  for (const inherited of chain) {
    for (const attribute of inherited.attributes) {
      assert.ok(!expectedAttributes.has(attribute.name), `${iface.name} inherits duplicate attribute ${attribute.name}`);
      expectedAttributes.set(attribute.name, attribute);
    }
    for (const operation of inherited.operations) {
      assert.ok(!expectedOperations.has(operation.name), `${iface.name} inherits duplicate operation ${operation.name}`);
      expectedOperations.set(operation.name, operation);
    }
  }
  assert.deepEqual([...inheritedAttributes(iface)], [...expectedAttributes], `${iface.name} exposes its complete inherited attribute chain`);
  assert.deepEqual([...inheritedOperations(iface)], [...expectedOperations], `${iface.name} exposes its complete inherited operation chain`);
}

assert.deepEqual([...Object.keys(WEB_API_IMPLEMENTATIONS)].sort(), [...declaredImplementations].sort(),
  'each Lua binding implementation is declared once in AURORA_WEB_IDL');

const boundedFormData = new LuaFormDataFacade();
const datasetFixture = elementWithStyle('div');
datasetFixture.setAttribute('data-user-id', 'Ada');
const datasetFacade = new LuaDOMStringMapFacade(datasetFixture);
assert.equal(datasetFacade.get('userId'), 'Ada');
assert.equal(datasetFacade.has('userId'), true);
datasetFacade.set('luaValue', 'shared');
assert.equal(datasetFixture.getAttribute('data-lua-value'), 'shared');
assert.deepEqual(datasetFacade.keys(), ['userId', 'luaValue']);
assert.equal(datasetFacade.delete('luaValue'), true);
assert.equal(datasetFacade.delete('missing'), false);
const datasetKeysOverflow = elementWithStyle('div');
for (let index = 0; index <= MAX_LUA_HOST_SEQUENCE_LENGTH; index++) {
  datasetKeysOverflow._attrs.set(`data-key-${index}`, 'v');
}
assert.throws(() => new LuaDOMStringMapFacade(datasetKeysOverflow).keys(), /4096-key limit/);
datasetKeysOverflow._attrs.delete(`data-key-${MAX_LUA_HOST_SEQUENCE_LENGTH}`);
assert.equal(new LuaDOMStringMapFacade(datasetKeysOverflow).keys().length, MAX_LUA_HOST_SEQUENCE_LENGTH);
const datasetAttributeScanOverflow = elementWithStyle('div');
for (let index = 0; index <= MAX_DOM_TRAVERSAL_NODES; index++) {
  datasetAttributeScanOverflow._attrs.set(`aria-${index}`, 'v');
}
assert.throws(() => new LuaDOMStringMapFacade(datasetAttributeScanOverflow).keys(), /65536-attribute limit/);
datasetAttributeScanOverflow._attrs.delete(`aria-${MAX_DOM_TRAVERSAL_NODES}`);
assert.deepEqual(new LuaDOMStringMapFacade(datasetAttributeScanOverflow).keys(), []);
const datasetKeyBytesBoundary = elementWithStyle('div');
datasetKeyBytesBoundary._attrs.set(`data-${'x'.repeat(5 * 1024 * 1024)}`, 'v');
assert.equal(new LuaDOMStringMapFacade(datasetKeyBytesBoundary).keys()[0]?.length, 5 * 1024 * 1024);
datasetKeyBytesBoundary._attrs.set('data-extra', 'v');
assert.throws(() => new LuaDOMStringMapFacade(datasetKeyBytesBoundary).keys(), /5242880-byte limit/);
for (let index = 0; index < 4096; index++) boundedFormData.append('k', 'v');
assert.throws(() => boundedFormData.append('k', 'overflow'), /4096-entry limit/);
assert.throws(() => new LuaFormDataFacade([['large', 'x'.repeat(4 * 1024 * 1024 + 1)]]), /4194304-byte limit/);
assert.equal(boundedFormData.keys().length, MAX_LUA_HOST_SEQUENCE_LENGTH);
assert.equal(boundedFormData.values().length, MAX_LUA_HOST_SEQUENCE_LENGTH);
assert.throws(() => boundedFormData.snapshotEntries(), /4096-item limit/);
const formDataEntryBoundary = new LuaFormDataFacade(Array.from({ length: 1365 }, (_, index): [string, string] => [`k${index}`, 'v']));
assert.equal(formDataEntryBoundary.snapshotEntries().length, 1365);
assert.throws(() => new LuaFormDataFacade(Array.from({ length: 1366 }, (_, index): [string, string] => [`k${index}`, 'v'])).snapshotEntries(), /4096-item limit/);

const timers = new Map<number, () => void>();
const errors: unknown[] = [];
let nextTimer = 1;
let lastScheduledTimeout = 0;
let layoutFlushCalls = 0;
const elementScrollCalls: Array<{ target: Element; x: number; y: number }> = [];
const engineStorage = new EngineStorage('https://aurora.test/bindings.html');
const engine: any = {
  currentUrl: 'https://aurora.test/bindings.html',
  navigator: new EngineNavigator(),
  navigations: [] as string[],
  reloads: 0,
  viewport: { width: 800, height: 600 },
  dpr: 2,
  rootScroll: { x: 12, y: 34 },
  flushLayout() { layoutFlushCalls++; },
  layoutEngine: { whiteSpaceTrimRange(node: Text) { return { start: 0, end: node.data.length }; } },
  setElementScroll(target: Element, x: number, y: number) {
    elementScrollCalls.push({ target, x, y });
    (target as any)._scrollX = x;
    (target as any)._scrollY = y;
    const scroll = (target as any)._primaryBox?.scroll;
    if (scroll) {
      scroll.x = x;
      scroll.y = y;
    }
  },
  get localStorageArea() { return engineStorage.localStorageArea; },
  get sessionStorageArea() { return engineStorage.sessionStorageArea; },
  invalidateGuard: 0,
  focusedElement: null as any,
  layoutInvalidations: 0,
  invalidate(kind: string) { if (kind === 'layout') this.layoutInvalidations++; },
  requestFocus(target: any) { this.focusedElement = target; },
  invalidateScopedDom() {},
  requestPaint() {},
  reportError(error: unknown) { errors.push(error); },
  log() {},
  navigate(url: string, navigation: any = { kind: 'push' }) {
    const resolved = new URL(url, this.currentUrl).href;
    this.navigations.push(resolved);
    this.currentUrl = resolved;
    this.sessionHistory.commitNavigation(resolved, navigation);
  },
  setHistoryUrl(url: string) { this.currentUrl = url; },
  loadUrl(url: string, navigation: any) {
    this.currentUrl = url;
    this.sessionHistory.commitNavigation(url, navigation);
  },
  reloadDocument() { this.reloads++; },
  scheduleTimeout(callback: () => void) {
    const id = nextTimer++;
    lastScheduledTimeout = id;
    timers.set(id, callback);
    return id;
  },
  clearTimer(id: number) { timers.delete(id); },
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
engine.sessionHistory = new EngineSessionHistory(engine);
engine.sessionHistory.commitNavigation(engine.currentUrl, { kind: 'replace' });

const document = new Document();
const html = elementWithStyle('html');
const body = elementWithStyle('body');
document.documentElement = html;
document.body = body;
document.appendChild(html);
html.appendChild(body);
document._engine = engine;
engine.document = document;
const rectTarget = document.createElement('div');
rectTarget._primaryBox = { x: 120, y: 90, width: 30, height: 20, display: 'block' };
document.body.appendChild(rectTarget);
const innerTextFixture = document.createElement('div');
innerTextFixture.appendChild(document.createTextNode('Lua visible text'));
const scrollFixture = document.createElement('div');
scrollFixture._primaryBox = { scroll: { x: 3, y: 4 } };
const innerTextOutputOverflowFixture = document.createElement('div');
innerTextOutputOverflowFixture.appendChild(document.createTextNode('xxx'));
innerTextOutputOverflowFixture._computedStyle = new Map([['text-transform', 'full-width']]);
assert.throws(() => innerTextFor(engine, innerTextOutputOverflowFixture, 8), /8-byte output limit/);
const innerTextOverflowFixture = document.createElement('div');
innerTextOverflowFixture.appendChild(document.createTextNode('x'.repeat(5 * 1024 * 1024 + 1)));
const rectSequenceOverflow = document.createElement('span');
const rectOverflowFragments = Array.from({ length: MAX_LUA_HOST_SEQUENCE_LENGTH + 1 }, (_, lineIndex) => ({
  element: rectSequenceOverflow, lineIndex, x: 0, y: lineIndex, width: 1, height: 1, style: null,
}));
rectSequenceOverflow._primaryBox = {
  display: 'inline', fragments: rectOverflowFragments,
  lineInfos: rectOverflowFragments.map(() => ({})), children: [],
};
document.body.appendChild(rectSequenceOverflow);
const elementFromPointCalls: Array<{ clientX: number; clientY: number; docX: number; docY: number }> = [];
const elementsFromPointCalls: Array<{ clientX: number; clientY: number; docX: number; docY: number }> = [];
engine.input = {
  hit(point: { clientX: number; clientY: number; docX: number; docY: number }) {
    elementFromPointCalls.push(point);
    return { element: body };
  },
  hits(point: { clientX: number; clientY: number; docX: number; docY: number }) {
    elementsFromPointCalls.push(point);
    return [{ element: body }, { element: html }];
  },
};

const runtime = await LuaScriptRuntime.create(engine);
const formDataEntryLimit = new LuaFormDataFacade(Array.from({ length: 1365 }, (_, index): [string, string] => [`k${index}`, 'v']));
const runtimeInternals = runtime as any;
runtimeInternals.setGlobal('formDataEntryLimit', formDataEntryLimit);
runtimeInternals.setGlobal('rectTarget', rectTarget);
runtimeInternals.setGlobal('innerTextFixture', innerTextFixture);
runtimeInternals.setGlobal('scrollFixture', scrollFixture);
runtimeInternals.setGlobal('innerTextOverflowFixture', innerTextOverflowFixture);
runtimeInternals.setGlobal('rectSequenceOverflow', rectSequenceOverflow);
const disposedDialogFixture = document.createElement('dialog');
let disposedDialogCloseEvents = 0;
disposedDialogFixture.addEventListener('close', () => { disposedDialogCloseEvents++; });
runtimeInternals.setGlobal('disposedDialogFixture', disposedDialogFixture);
const appendFixtureChild = (parent: any, child: any): void => {
  child.parentNode = parent;
  child.ownerDocument = document;
  parent.childNodes.push(child);
};
const normalizeNodeBoundary = document.createElement('div');
for (let index = 0; index < MAX_DOM_TRAVERSAL_NODES; index++) {
  appendFixtureChild(normalizeNodeBoundary, document.createTextNode(''));
}
const normalizeNodeOverflow = document.createElement('div');
appendFixtureChild(normalizeNodeOverflow, document.createTextNode(''));
for (let index = 0; index < MAX_DOM_TRAVERSAL_NODES; index++) {
  appendFixtureChild(normalizeNodeOverflow, document.createComment(''));
}
const normalizeByteBoundary = document.createElement('div');
appendFixtureChild(normalizeByteBoundary, document.createTextNode('x'.repeat(MAX_DOM_NORMALIZE_TEXT_BYTES)));
const normalizeByteOverflow = document.createElement('div');
appendFixtureChild(normalizeByteOverflow, document.createTextNode('left'));
appendFixtureChild(normalizeByteOverflow, document.createTextNode('right'));
appendFixtureChild(normalizeByteOverflow, document.createTextNode('x'.repeat(MAX_DOM_NORMALIZE_TEXT_BYTES + 1)));
const runtimeWithTestGlobals = runtime as any;
runtimeWithTestGlobals.setGlobal('normalizeNodeBoundary', normalizeNodeBoundary);
runtimeWithTestGlobals.setGlobal('normalizeNodeOverflow', normalizeNodeOverflow);
runtimeWithTestGlobals.setGlobal('normalizeByteBoundary', normalizeByteBoundary);
runtimeWithTestGlobals.setGlobal('normalizeByteOverflow', normalizeByteOverflow);
const equalityNodeBoundaryLeft = new DocumentFragment(document);
const equalityNodeBoundaryRight = new DocumentFragment(document);
for (let index = 0; index < MAX_DOM_TRAVERSAL_NODES - 1; index++) {
  appendFixtureChild(equalityNodeBoundaryLeft, document.createComment(''));
  appendFixtureChild(equalityNodeBoundaryRight, document.createComment(''));
}
const equalityNodeOverflow = new DocumentFragment(document);
for (let index = 0; index < MAX_DOM_TRAVERSAL_NODES; index++) {
  appendFixtureChild(equalityNodeOverflow, document.createComment(''));
}
const equalityByteBoundaryLeft = document.createTextNode('x'.repeat(MAX_DOM_EQUALITY_STRING_BYTES - '#text'.length));
const equalityByteBoundaryRight = document.createTextNode('x'.repeat(MAX_DOM_EQUALITY_STRING_BYTES - '#text'.length));
const equalityByteOverflow = document.createTextNode('x'.repeat(MAX_DOM_EQUALITY_STRING_BYTES - '#text'.length + 1));
const equalityAttributePrefixLeft = document.createElementNS('urn:elements', 'root');
const equalityAttributePrefixRight = document.createElementNS('urn:elements', 'root');
equalityAttributePrefixLeft._attrs.set('first:label', 'value');
equalityAttributePrefixLeft._attributeNamespaces.set('first:label', 'urn:attributes');
equalityAttributePrefixRight._attrs.set('second:label', 'value');
equalityAttributePrefixRight._attributeNamespaces.set('second:label', 'urn:attributes');
const equalityAttributeNamespaceMismatch = document.createElementNS('urn:elements', 'root');
equalityAttributeNamespaceMismatch._attrs.set('other:label', 'value');
equalityAttributeNamespaceMismatch._attributeNamespaces.set('other:label', 'urn:other-attributes');
const equalityDuplicateAttributesLeft = document.createElementNS('urn:elements', 'root');
const equalityDuplicateAttributesRight = document.createElementNS('urn:elements', 'root');
equalityDuplicateAttributesLeft._attrs.set('first:label', 'one');
equalityDuplicateAttributesLeft._attributeNamespaces.set('first:label', 'urn:attributes');
equalityDuplicateAttributesLeft._attrs.set('second:label', 'two');
equalityDuplicateAttributesLeft._attributeNamespaces.set('second:label', 'urn:attributes');
equalityDuplicateAttributesRight._attrs.set('third:label', 'two');
equalityDuplicateAttributesRight._attributeNamespaces.set('third:label', 'urn:attributes');
equalityDuplicateAttributesRight._attrs.set('fourth:label', 'one');
equalityDuplicateAttributesRight._attributeNamespaces.set('fourth:label', 'urn:attributes');
const equalityAttributeOverflow = document.createElement('div');
for (let index = 0; index < MAX_DOM_TRAVERSAL_NODES; index++) {
  equalityAttributeOverflow._attrs.set(`data-${index}`, 'v');
}
runtimeWithTestGlobals.setGlobal('equalityNodeBoundaryLeft', equalityNodeBoundaryLeft);
runtimeWithTestGlobals.setGlobal('equalityNodeBoundaryRight', equalityNodeBoundaryRight);
runtimeWithTestGlobals.setGlobal('equalityNodeOverflow', equalityNodeOverflow);
runtimeWithTestGlobals.setGlobal('equalityByteBoundaryLeft', equalityByteBoundaryLeft);
runtimeWithTestGlobals.setGlobal('equalityByteBoundaryRight', equalityByteBoundaryRight);
runtimeWithTestGlobals.setGlobal('equalityByteOverflow', equalityByteOverflow);
runtimeWithTestGlobals.setGlobal('equalityAttributePrefixLeft', equalityAttributePrefixLeft);
runtimeWithTestGlobals.setGlobal('equalityAttributePrefixRight', equalityAttributePrefixRight);
runtimeWithTestGlobals.setGlobal('equalityAttributeNamespaceMismatch', equalityAttributeNamespaceMismatch);
runtimeWithTestGlobals.setGlobal('equalityDuplicateAttributesLeft', equalityDuplicateAttributesLeft);
runtimeWithTestGlobals.setGlobal('equalityDuplicateAttributesRight', equalityDuplicateAttributesRight);
runtimeWithTestGlobals.setGlobal('equalityAttributeOverflow', equalityAttributeOverflow);
const cloneTextFixture = document.createTextNode('text source');
const cloneCommentFixture = document.createComment('comment source');
assert.equal(cloneTextFixture.ownerDocument, document, 'Document.createTextNode sets ownerDocument before insertion');
assert.equal(cloneCommentFixture.ownerDocument, document, 'Document.createComment sets ownerDocument before insertion');
const cloneFragmentFixture = new DocumentFragment(document);
appendFixtureChild(cloneFragmentFixture, document.createTextNode('fragment text'));
appendFixtureChild(cloneFragmentFixture, document.createComment('fragment comment'));
const cloneDoctypeFixture = new DocumentType('html');
cloneDoctypeFixture.ownerDocument = document;
const cloneByteBoundaryFixture = document.createTextNode('x'.repeat(MAX_DOM_CLONE_STRING_BYTES));
cloneByteBoundaryFixture.ownerDocument = document;
const cloneByteOverflowText = document.createTextNode('x'.repeat(MAX_DOM_CLONE_STRING_BYTES + 1));
cloneByteOverflowText.ownerDocument = document;
const cloneByteOverflowParent = document.createElement('div');
cloneByteOverflowParent.appendChild(cloneByteOverflowText);
const cloneDocumentFixture = new Document();
cloneDocumentFixture._title = 'cloned document title';
cloneDocumentFixture.compatMode = 'BackCompat';
cloneDocumentFixture.readyState = 'complete';
const cloneDocumentDoctype = new DocumentType('html');
const cloneDocumentHtml = elementWithStyle('html');
const cloneDocumentHead = elementWithStyle('head');
const cloneDocumentBody = elementWithStyle('body');
const appendCloneDocumentChild = (parent: any, child: any): void => {
  child.parentNode = parent;
  child.ownerDocument = cloneDocumentFixture;
  parent.childNodes.push(child);
};
appendCloneDocumentChild(cloneDocumentFixture, cloneDocumentDoctype);
appendCloneDocumentChild(cloneDocumentFixture, cloneDocumentHtml);
appendCloneDocumentChild(cloneDocumentHtml, cloneDocumentHead);
appendCloneDocumentChild(cloneDocumentHtml, cloneDocumentBody);
cloneDocumentFixture.documentElement = cloneDocumentHtml;
cloneDocumentFixture.head = cloneDocumentHead;
cloneDocumentFixture.body = cloneDocumentBody;
const cloneCacheFixture = document.createElement('input');
cloneCacheFixture.ownerDocument = document;
cloneCacheFixture._engine = engine;
cloneCacheFixture._computedStyle = { sentinel: true };
cloneCacheFixture._boxes = [{ sentinel: true }];
cloneCacheFixture._listeners = new Map([['clone-test', [{ fn: () => {}, capture: false, once: false }]]]);
cloneCacheFixture._value = 'live value';
cloneCacheFixture._state.checked = false;
cloneCacheFixture._state.disabled = true;
cloneCacheFixture.style.setProperty('color', 'red');
const cloneClassOverflowFixture = document.createElement('div');
for (let index = 0; index < MAX_DOM_TRAVERSAL_NODES; index++) {
  (cloneClassOverflowFixture.classList as any)._set.add(`class-${index}`);
}
const cloneStyleOverflowFixture = document.createElement('div');
for (let index = 0; index < MAX_DOM_TRAVERSAL_NODES; index++) {
  (cloneStyleOverflowFixture.style as any)._props.set(`--style-${index}`, '');
}
for (const [name, value] of Object.entries({
  cloneTextFixture, cloneCommentFixture, cloneFragmentFixture, cloneDoctypeFixture,
  cloneByteBoundaryFixture, cloneByteOverflowText, cloneByteOverflowParent,
  cloneDocumentFixture, cloneCacheFixture, cloneClassOverflowFixture, cloneStyleOverflowFixture,
})) runtimeWithTestGlobals.setGlobal(name, value);
const variadicTostringFailure = `
  local target = document:createElement("div")
  target.className = "keep"
  local throwingString = setmetatable({}, {
    __tostring = function() error(string.rep("e", 5 * 1024 * 1024 + 1), 0) end,
  })
  local ok, message = pcall(function() target.classList:add(throwingString) end)
  assert(not ok and string.find(message, "aggregate limit", 1, true),
    "an oversized __tostring error is rejected by the variadic string quota: " .. tostring(message))
  assert(target.className == "keep", "a __tostring conversion failure does not mutate the host object")
`;
assert.equal(await runtime.execute(variadicTostringFailure, 'lua-variadic-tostring-quota.lua'), true, errors.map(String).join('\n'));
assert.equal(errors.length, 0, errors.map(String).join('\n'));
const source = `
  local fixtureDoctype = cloneDocumentFixture.doctype
  assert(fixtureDoctype.nodeType == 10 and fixtureDoctype.nodeName == "html"
    and fixtureDoctype.ownerDocument == cloneDocumentFixture,
    "Document.doctype exposes its DocumentType through the shared Node binding")
  assert(cloneDocumentFixture.compatMode == "BackCompat", "Document.compatMode is read-only")
  local compatModeWriteOk = pcall(function() cloneDocumentFixture.compatMode = "CSS1Compat" end)
  assert(not compatModeWriteOk and cloneDocumentFixture.compatMode == "BackCompat",
    "Document.compatMode cannot be overwritten from Lua")
  local section = document:createElement("section")
  assert(not section:hasChildNodes())
  assert(section.localName == "section", "HTML Element.localName is lowercase and read-only")
  local localNameWriteOk = pcall(function() section.localName = "changed" end)
  assert(not localNameWriteOk and section.localName == "section",
    "Element.localName cannot be overwritten from Lua")
  assert(innerTextFixture.innerText == "Lua visible text", "Element.innerText reads visible text through the shared layout helper")
  innerTextFixture.innerText = "assigned by Lua"
  assert(innerTextFixture.textContent == "assigned by Lua", "Element.innerText writes through textContent")
  assert(document.isConnected, "the Document root is connected")
  assert(document:getRootNode() == document, "the Document is its own root")
  assert(section:getRootNode() == section, "a detached Element is its own root")
  local rect = rectTarget:getBoundingClientRect()
  assert(type(rect) == "userdata" and rect.x == 108 and rect.y == 56
    and rect.left == 108 and rect.top == 56 and rect.right == 138 and rect.bottom == 76
    and rect.width == 30 and rect.height == 20,
    "Element.getBoundingClientRect returns a readonly viewport-relative DOMRectReadOnly snapshot")
  local rectWriteOk = pcall(function() rect.x = 0 end)
  assert(not rectWriteOk and rect.x == 108, "DOMRectReadOnly fields cannot be written")
  local rectJson = rect:toJSON()
  assert(type(rectJson) == "table" and rectJson.x == 108 and rectJson.y == 56
    and rectJson.width == 30 and rectJson.height == 20 and rectJson.left == 108
    and rectJson.right == 138 and rectJson.top == 56 and rectJson.bottom == 76,
    "DOMRectReadOnly.toJSON returns an explicit eight-field Lua table snapshot")
  rectJson.x = 0
  assert(rect.x == 108, "DOMRectReadOnly.toJSON is detached from its source userdata")
  local emptyRect = document:createElement("div"):getBoundingClientRect()
  assert(emptyRect.x == 0 and emptyRect.y == 0 and emptyRect.width == 0 and emptyRect.height == 0,
    "Element.getBoundingClientRect returns a zero rect for elements without a layout box: "
      .. tostring(emptyRect.x) .. "," .. tostring(emptyRect.y) .. ","
      .. tostring(emptyRect.width) .. "," .. tostring(emptyRect.height))
  local blockRects = rectTarget:getClientRects()
  assert(#blockRects == 1 and blockRects[1].x == 108 and blockRects[1].y == 56
    and blockRects[1].width == 30 and blockRects[1].height == 20,
    "Element.getClientRects returns viewport-relative DOMRectReadOnly userdata")
  assert(#document:createElement("div"):getClientRects() == 0,
    "Element.getClientRects returns an empty sequence when no layout box exists")
  local rectSequenceOk, rectSequenceError = pcall(function()
    return rectSequenceOverflow:getClientRects()
  end)
  assert(not rectSequenceOk and string.find(rectSequenceError, "Element.getClientRects exceeded geometry results budget (4096)", 1, true),
    "Element.getClientRects reports the shared geometry result quota")
  local priorityStyle = document:createElement("div").style
  priorityStyle:setProperty("color", "red", "important")
  assert(priorityStyle:getPropertyPriority("color") == "important")
  priorityStyle:setProperty("color", "blue")
  assert(priorityStyle:getPropertyPriority("color") == ""
    and priorityStyle:getPropertyPriority("missing") == "")
  local orderedStyle = document:createElement("div").style
  orderedStyle:setProperty("color", "red")
  orderedStyle:setProperty("background-color", "blue")
  assert(orderedStyle.length == 2 and orderedStyle:item(0) == "color"
    and orderedStyle:item(1) == "background-color")
  assert(orderedStyle:item(2) == "" and orderedStyle:item(4294967295) == "")
  local namedAttributes = document:createElement("div")
  namedAttributes:setAttribute("data-first", "1")
  namedAttributes:setAttribute("title", "two")
  local attributeNames = namedAttributes:getAttributeNames()
  assert(#attributeNames == 2 and attributeNames[1] == "data-first" and attributeNames[2] == "title",
    "Element.getAttributeNames returns ordered attribute names")

  local first = document:createTextNode("before")
  local marker = document:createComment("marker")
  local nodeValueText = document:createTextNode("text before")
  local nodeValueComment = document:createComment("comment before")
  assert(nodeValueText.nodeValue == "text before" and nodeValueComment.nodeValue == "comment before",
    "Node.nodeValue reads Text and Comment data")
  nodeValueText.nodeValue = 42
  nodeValueComment.nodeValue = "comment after"
  assert(nodeValueText.nodeValue == "42" and nodeValueComment.nodeValue == "comment after",
    "Node.nodeValue converts assigned values and updates CharacterData")
  nodeValueText.nodeValue = nil
  nodeValueComment.nodeValue = nil
  assert(nodeValueText.nodeValue == "" and nodeValueComment.nodeValue == "",
    "a nil Node.nodeValue assignment clears Text and Comment data")
  local nodeValueElement = document:createElement("div")
  local retainedNodeValueChild = document:createTextNode("retained")
  nodeValueElement:appendChild(retainedNodeValueChild)
  local nodeValueFragment = document:createDocumentFragment()
  local retainedFragmentNode = document:createTextNode("fragment child")
  nodeValueFragment:appendChild(retainedFragmentNode)
  nodeValueElement.nodeValue = "ignored"
  nodeValueFragment.nodeValue = "ignored"
  document.nodeValue = "ignored"
  assert(nodeValueElement.nodeValue == nil and nodeValueElement.firstChild == retainedNodeValueChild
    and nodeValueFragment.nodeValue == nil and nodeValueFragment.firstChild == retainedFragmentNode
    and document.nodeValue == nil,
    "Node.nodeValue is null and writing it does not affect Element, Document, or DocumentFragment")
  section:appendChild(first)
  section:appendChild(marker)
  assert(not section.isConnected, "a detached subtree is not connected to its document")
  assert(first:getRootNode() == section and marker:getRootNode() == section,
    "Text and Comment nodes in a detached subtree share the Element root")
  local siblingParent = document:createElement("div")
  local leftSibling = document:createElement("i")
  local textGap = document:createTextNode("gap")
  local middleSibling = document:createElement("b")
  local commentGap = document:createComment("gap")
  local rightSibling = document:createElement("u")
  siblingParent:append(leftSibling, textGap, middleSibling, commentGap, rightSibling)
  assert(leftSibling.previousElementSibling == nil and leftSibling.nextElementSibling == middleSibling)
  assert(textGap.previousElementSibling == leftSibling and textGap.nextElementSibling == middleSibling)
  assert(middleSibling.previousElementSibling == leftSibling and middleSibling.nextElementSibling == rightSibling)
  assert(rightSibling.previousElementSibling == middleSibling and rightSibling.nextElementSibling == nil)
  assert(siblingParent.firstElementChild == leftSibling and siblingParent.lastElementChild == rightSibling)
  local emptyChildren = document:createElement("div")
  assert(emptyChildren.firstElementChild == nil and emptyChildren.lastElementChild == nil)
  local fragmentChildrenFixture = document:createDocumentFragment()
  assert(#fragmentChildrenFixture.children == 0 and fragmentChildrenFixture.firstElementChild == nil
    and fragmentChildrenFixture.lastElementChild == nil,
    "an empty DocumentFragment has empty element children and nil endpoints")
  local fragmentFirstElement = document:createElement("i")
  local fragmentTextGap = document:createTextNode("gap")
  local fragmentCommentGap = document:createComment("gap")
  local fragmentLastElement = document:createElement("b")
  fragmentChildrenFixture:appendChild(fragmentFirstElement)
  fragmentChildrenFixture:appendChild(fragmentTextGap)
  fragmentChildrenFixture:appendChild(fragmentCommentGap)
  fragmentChildrenFixture:appendChild(fragmentLastElement)
  local fragmentChildrenSnapshot = fragmentChildrenFixture.children
  assert(#fragmentChildrenSnapshot == 2 and fragmentChildrenSnapshot[1] == fragmentFirstElement
    and fragmentChildrenSnapshot[2] == fragmentLastElement
    and fragmentChildrenFixture.firstElementChild == fragmentFirstElement
    and fragmentChildrenFixture.lastElementChild == fragmentLastElement,
    "DocumentFragment element children preserve identity and skip Text and Comment nodes")
  fragmentChildrenFixture:removeChild(fragmentFirstElement)
  assert(#fragmentChildrenSnapshot == 2 and #fragmentChildrenFixture.children == 1
    and fragmentChildrenFixture.firstElementChild == fragmentLastElement
    and fragmentChildrenFixture.lastElementChild == fragmentLastElement,
    "DocumentFragment children is a snapshot and subsequent reads reflect mutation")
  document.body:appendChild(section)

  local svgNamespace = "http://www.w3.org/2000/svg"
  local fragment = document:createDocumentFragment()
  local svgRoot = document:createElementNS(svgNamespace, "svg")
  local svgCircle = document:createElementNS(svgNamespace, "circle")
  local noNamespaceElement = document:createElementNS(nil, "custom-widget")
  assert(fragment.nodeType == 11 and fragment.ownerDocument == document,
    "createDocumentFragment returns an owned DocumentFragment userdata")
  assert(svgRoot.namespaceURI == svgNamespace and svgCircle.namespaceURI == svgNamespace,
    "createElementNS preserves the requested namespace")
  assert(svgRoot.localName == "svg" and svgCircle.localName == "circle"
    and noNamespaceElement.localName == "custom-widget",
    "Element.localName preserves SVG and namespace-less element names")
  assert(svgRoot.nodeName == "svg" and svgCircle.nodeName == "circle",
    "createElementNS preserves case-sensitive SVG node names")
  assert(noNamespaceElement.namespaceURI == nil and noNamespaceElement.nodeName == "custom-widget",
    "createElementNS accepts a nil namespace")
  svgRoot:appendChild(svgCircle)
  fragment:appendChild(svgRoot)
  fragment:appendChild(noNamespaceElement)
  local fragmentParent = document:createElement("main")
  local beforeFragment = document:createElement("i")
  local afterFragment = document:createElement("b")
  fragmentParent:appendChild(beforeFragment)
  fragmentParent:appendChild(afterFragment)
  local fragmentObserver = MutationObserver(function() end)
  fragmentObserver:observe(fragment, { childList = true })
  fragmentObserver:observe(fragmentParent, { childList = true })
  fragmentParent:insertBefore(fragment, afterFragment)
  local fragmentRecords = fragmentObserver:takeRecords()
  assert(fragment.firstChild == nil and fragmentParent.childNodes[2] == svgRoot and
    fragmentParent.childNodes[3] == noNamespaceElement,
    "inserting a DocumentFragment moves all children in order and empties it")
  assert(svgRoot.firstChild == svgCircle and svgCircle.ownerDocument == document,
    "DocumentFragment insertion preserves nested nodes and ownerDocument")
  assert(#fragmentRecords == 2 and fragmentRecords[1].target == fragment and
    #fragmentRecords[1].removedNodes == 2 and fragmentRecords[2].target == fragmentParent and
    #fragmentRecords[2].addedNodes == 2 and fragmentRecords[2].previousSibling == beforeFragment and
    fragmentRecords[2].nextSibling == afterFragment,
    "DocumentFragment insertion queues one removal and one ordered insertion record")
  fragmentObserver:disconnect()

  local convenienceTarget = document:createElement("div")
  local appendedElement = document:createElement("i")
  convenienceTarget:append("before ", appendedElement, " after")
  assert(#convenienceTarget.childNodes == 3 and convenienceTarget.childNodes[1].textContent == "before " and
    convenienceTarget.childNodes[2] == appendedElement and convenienceTarget.childNodes[3].textContent == " after",
    "Element.append accepts ordered Node and string arguments")
  local prependedElement = document:createElement("b")
  convenienceTarget:prepend("start", prependedElement, "end")
  assert(#convenienceTarget.childNodes == 6 and convenienceTarget.childNodes[1].textContent == "start" and
    convenienceTarget.childNodes[2] == prependedElement and convenienceTarget.childNodes[3].textContent == "end" and
    convenienceTarget.childNodes[4].textContent == "before " and convenienceTarget.childNodes[5] == appendedElement,
    "Element.prepend keeps Node and string arguments in order ahead of existing children")
  local replacementElement = document:createElement("strong")
  convenienceTarget:replaceChildren(replacementElement, "replacement")
  assert(#convenienceTarget.childNodes == 2 and convenienceTarget.childNodes[1] == replacementElement and
    convenienceTarget.childNodes[2].textContent == "replacement",
    "Element.replaceChildren replaces children with ordered Nodes and Text")
  convenienceTarget:replaceChildren()
  assert(not convenienceTarget:hasChildNodes(), "Element.replaceChildren with no arguments clears children")
  local replaceWithParent = document:createElement("div")
  local replaceWithTarget = document:createElement("i")
  local replaceWithTail = document:createElement("u")
  local replacementA = document:createElement("b")
  local replacementB = document:createElement("strong")
  replaceWithParent:append(replaceWithTarget, replaceWithTail)
  replaceWithTarget:replaceWith("before", replacementA, "between", replacementB, "after")
  assert(#replaceWithParent.childNodes == 6 and replaceWithParent.childNodes[1].textContent == "before" and
    replaceWithParent.childNodes[2] == replacementA and replaceWithParent.childNodes[3].textContent == "between" and
    replaceWithParent.childNodes[4] == replacementB and replaceWithParent.childNodes[5].textContent == "after" and
    replaceWithParent.childNodes[6] == replaceWithTail and replaceWithTarget.parentNode == nil,
    "Element.replaceWith replaces its target with ordered Node and Text arguments")
  local siblingInsertParent = document:createElement("div")
  local siblingInsertTarget = document:createElement("i")
  local siblingInsertTail = document:createElement("u")
  siblingInsertParent:append(siblingInsertTarget, siblingInsertTail)
  local siblingSource = document:createElement("div")
  local beforeNodeA, beforeNodeB = document:createElement("b"), document:createElement("strong")
  local afterNodeA, afterNodeB = document:createElement("em"), document:createElement("small")
  siblingSource:append(beforeNodeA, beforeNodeB, afterNodeA, afterNodeB)
  siblingInsertTarget:before("before-a", beforeNodeA, "before-b", beforeNodeB)
  siblingInsertTarget:after("after-a", afterNodeA, "after-b", afterNodeB)
  assert(#siblingInsertParent.childNodes == 10
    and siblingInsertParent.childNodes[1].textContent == "before-a"
    and siblingInsertParent.childNodes[2] == beforeNodeA
    and siblingInsertParent.childNodes[3].textContent == "before-b"
    and siblingInsertParent.childNodes[4] == beforeNodeB
    and siblingInsertParent.childNodes[5] == siblingInsertTarget
    and siblingInsertParent.childNodes[6].textContent == "after-a"
    and siblingInsertParent.childNodes[7] == afterNodeA
    and siblingInsertParent.childNodes[8].textContent == "after-b"
    and siblingInsertParent.childNodes[9] == afterNodeB
    and siblingInsertParent.childNodes[10] == siblingInsertTail
    and not siblingSource:hasChildNodes(),
    "Element.before/after preserve variadic Node and Text order while moving siblings")
  local disconnectedSiblingTarget = document:createElement("i")
  local disconnectedSibling = document:createTextNode("stays detached")
  disconnectedSiblingTarget:before("ignored", disconnectedSibling)
  disconnectedSiblingTarget:after("ignored", disconnectedSibling)
  local detachedDocumentNoOp = pcall(function()
    disconnectedSiblingTarget:before(document)
    disconnectedSiblingTarget:after(document)
  end)
  assert(detachedDocumentNoOp and disconnectedSiblingTarget.parentNode == nil and disconnectedSibling.parentNode == nil,
    "Element.before/after on a disconnected target do not validate or move supplied Nodes")
  local siblingAtomicParent = document:createElement("div")
  local siblingAtomicTarget = document:createElement("i")
  local siblingAtomicTail = document:createElement("u")
  siblingAtomicParent:append(siblingAtomicTarget, siblingAtomicTail)
  local invalidSiblingNode = document:createTextNode("unmoved")
  local invalidBeforeOk = pcall(function() siblingAtomicTarget:before(invalidSiblingNode, document) end)
  local invalidAfterOk = pcall(function() siblingAtomicTarget:after(invalidSiblingNode, document) end)
  assert(not invalidBeforeOk and not invalidAfterOk and #siblingAtomicParent.childNodes == 2
    and siblingAtomicParent.firstChild == siblingAtomicTarget and siblingAtomicTarget.nextSibling == siblingAtomicTail
    and invalidSiblingNode.parentNode == nil,
    "Element.before/after reject invalid later nodes before moving earlier arguments")
  local tooManySiblingArgs = {}
  for index = 1, 4097 do tooManySiblingArgs[index] = "x" end
  local tooManyBeforeOk = pcall(function() siblingAtomicTarget:before(table.unpack(tooManySiblingArgs)) end)
  local tooManyAfterOk = pcall(function() siblingAtomicTarget:after(table.unpack(tooManySiblingArgs)) end)
  assert(not tooManyBeforeOk and not tooManyAfterOk and #siblingAtomicParent.childNodes == 2,
    "Element.before/after reject a variadic argument overflow before mutation")

  local atomicTarget = document:createElement("div")
  local retainedChild = document:createElement("u")
  atomicTarget:appendChild(retainedChild)
  local appendOk = pcall(function() atomicTarget:append("must not stick", {}) end)
  assert(not appendOk and #atomicTarget.childNodes == 1 and atomicTarget.firstChild == retainedChild,
    "an invalid later append argument is rejected before any child moves")
  local replaceOk = pcall(function()
    atomicTarget:replaceChildren(document:createTextNode("must not replace"), document)
  end)
  assert(not replaceOk and #atomicTarget.childNodes == 1 and atomicTarget.firstChild == retainedChild,
    "an invalid later replacement child is rejected before existing children are removed")
  local atomicReplaceWithParent = document:createElement("div")
  local atomicReplaceWithTarget = document:createElement("i")
  atomicReplaceWithParent:appendChild(atomicReplaceWithTarget)
  local replaceWithOk = pcall(function()
    atomicReplaceWithTarget:replaceWith(document:createTextNode("must not replace"), document)
  end)
  assert(not replaceWithOk and #atomicReplaceWithParent.childNodes == 1 and
    atomicReplaceWithParent.firstChild == atomicReplaceWithTarget,
    "an invalid later Element.replaceWith argument is rejected before the target is removed")
  local atArgumentLimit = {}
  for index = 1, 4096 do atArgumentLimit[index] = "" end
  atArgumentLimit[4097] = "overflow"
  local tooManyOk = pcall(function() atomicTarget:append(table.unpack(atArgumentLimit)) end)
  assert(not tooManyOk and #atomicTarget.childNodes == 1 and atomicTarget.firstChild == retainedChild,
    "Element.append rejects a 4097th child before mutation")

  assert(section:hasChildNodes())
  assert(section.isConnected and first.isConnected, "inserting a subtree connects its descendant nodes")
  assert(section:getRootNode() == document and first:getRootNode() == document,
    "inserting the subtree changes its descendants' root to the Document")
  assert(first.nodeType == 3 and first.nodeName == "#text")
  assert(marker.nodeType == 8)
  assert(section.firstChild == first)
  assert(first.nextSibling == marker)
  assert(marker.previousSibling == first)
  assert(first.parentNode == section)
  assert(document:createTextNode("fresh").textContent == "fresh")
  assert(first.children == nil and document.remove == nil)
  assert(#document.children == 1 and document.children[1] == document.documentElement)

  local inserted = document:createElement("em")
  section:insertBefore(inserted, first)
  assert(section.firstChild == inserted and inserted.nextSibling == first)
  local replacement = document:createElement("strong")
  section:replaceChild(replacement, inserted)
  assert(section.firstChild == replacement and inserted.parentNode == nil)
  assert(#section.children == 1 and section.children[1] == replacement)
  local removable = document:createElement("aside")
  section:appendChild(removable)
  assert(#section.children == 2)
  removable:remove()
  assert(#section.children == 1 and removable.parentNode == nil)
  assert(#document:getElementsByTagName("strong") == 1)
  replacement.className = "selected important"
  assert(#document:getElementsByClassName("selected") == 1)
  assert(#document:getElementsByClassName("selected important") == 1)

  local variadicTarget = document:createElement("div")
  variadicTarget.className = "keep"
  local atArgumentLimit = {}
  for index = 1, 4096 do atArgumentLimit[index] = "keep" end
  assert(pcall(function() variadicTarget.classList:add(table.unpack(atArgumentLimit)) end),
    "a variadic host call accepts 4096 arguments")
  atArgumentLimit[4097] = "overflow"
  assert(not pcall(function() variadicTarget.classList:add(table.unpack(atArgumentLimit)) end),
    "a variadic host call rejects its 4097th argument")
  assert(variadicTarget.className == "keep", "an argument-count overflow fails before mutating the host object")
  local oneMiB = string.rep("x", 1024 * 1024)
  local overByteLimit = { oneMiB, oneMiB, oneMiB, oneMiB, oneMiB, "y" }
  assert(not pcall(function() variadicTarget.classList:add(table.unpack(overByteLimit)) end),
    "a variadic host call rejects more than 5 MiB of UTF-8 strings")
  assert(variadicTarget.className == "keep", "a string-byte overflow fails before mutating the host object")
  local stringQuotaOk = pcall(function()
    atomicTarget:append(oneMiB, oneMiB, oneMiB, oneMiB, oneMiB, oneMiB)
  end)
  assert(not stringQuotaOk and #atomicTarget.childNodes == 1 and atomicTarget.firstChild == retainedChild,
    "NodeOrDOMString arguments share the variadic UTF-8 quota before mutation")

  do
    local oversized = string.rep("x", 5 * 1024 * 1024 + 1)
    local quotaTarget = document:createElement("div")
    quotaTarget:setAttribute("data-value", "stable")
    quotaTarget.textContent = "before"
    quotaTarget.style.color = "red"
    local attributeOk, attributeError = pcall(function()
      quotaTarget:setAttribute("data-value", oversized)
    end)
    assert(not attributeOk and string.find(attributeError, "aggregate limit", 1, true),
      "fixed DOMString arguments share a bounded aggregate before host conversion: ok=" .. tostring(attributeOk) ..
        " error=" .. tostring(attributeError))
    assert(quotaTarget:getAttribute("data-value") == "stable",
      "an oversized method argument fails before host mutation")
    local singleArgumentOk, singleArgumentError = pcall(function()
      return document:getElementById(oversized)
    end)
    assert(not singleArgumentOk and string.find(singleArgumentError, "conversion limit", 1, true),
      "a single non-variadic DOMString argument is bounded before host conversion")
    local propertyOk, propertyError = pcall(function() quotaTarget.textContent = oversized end)
    assert(not propertyOk and string.find(propertyError, "conversion limit", 1, true),
      "a DOMString property setter applies the same conversion limit")
    assert(quotaTarget.textContent == "before", "an oversized property value leaves the DOM unchanged")
    local nodeValueText = document:createTextNode("stable")
    local nodeValueOk, nodeValueError = pcall(function() nodeValueText.nodeValue = oversized end)
    assert(not nodeValueOk and string.find(nodeValueError, "conversion limit", 1, true)
      and nodeValueText.nodeValue == "stable",
      "an oversized nullable Node.nodeValue fails before changing CharacterData")
    local styleOk, styleError = pcall(function() quotaTarget.style.color = oversized end)
    assert(not styleOk and string.find(styleError, "conversion limit", 1, true),
      "a direct CSSStyleDeclaration string property is bounded")
    assert(quotaTarget.style.color == "red", "an oversized style value leaves the style unchanged")
    local keyOk, keyError = pcall(function() return quotaTarget[oversized] end)
    assert(not keyOk and string.find(keyError, "conversion limit", 1, true),
      "an oversized host property key is rejected before copying")
  end

  section:remove()
  assert(not section.isConnected and not first.isConnected, "removing a subtree disconnects its descendants")
  document.body:appendChild(section)

  local anchor = document:createElement("div")
  document.body:appendChild(anchor)
  local before = document:createElement("b")
  local first = document:createElement("i")
  local last = document:createElement("u")
  local after = document:createElement("small")
  assert(anchor:insertAdjacentElement("beforebegin", before) == before)
  assert(anchor:insertAdjacentElement("afterbegin", first) == first)
  assert(anchor:insertAdjacentElement("beforeend", last) == last)
  assert(anchor:insertAdjacentElement("afterend", after) == after)
  assert(before.nextSibling == anchor and anchor.firstChild == first)
  assert(anchor.lastChild == last and anchor.nextSibling == after)
  assert(anchor:insertAdjacentElement("invalid", document:createElement("hr")) == nil)

  local htmlAnchor = document:createElement("div")
  document.body:appendChild(htmlAnchor)
  htmlAnchor:insertAdjacentHTML("beforebegin", "<b>before</b>")
  htmlAnchor:insertAdjacentHTML("afterbegin", "<i>first</i>")
  htmlAnchor:insertAdjacentHTML("beforeend", "<u>last</u>")
  htmlAnchor:insertAdjacentHTML("afterend", "<small>after</small>")
  local htmlPrevious, htmlNext = htmlAnchor.previousSibling, htmlAnchor.nextSibling
  assert(htmlPrevious.textContent == "before" and htmlPrevious.nodeName == "B")
  assert(htmlAnchor.firstChild.textContent == "first" and htmlAnchor.firstChild.nodeName == "I")
  assert(htmlAnchor.lastChild.textContent == "last" and htmlAnchor.lastChild.nodeName == "U")
  assert(htmlNext.textContent == "after" and htmlNext.nodeName == "SMALL")
  htmlAnchor:insertAdjacentHTML("invalid", "<em>ignored</em>")
  assert(htmlAnchor.previousSibling == htmlPrevious and htmlAnchor.nextSibling == htmlNext
    and #htmlAnchor.childNodes == 2, "an invalid position leaves the DOM unchanged")

  assert(window.devicePixelRatio == 2, "Window.devicePixelRatio reads the Engine DPR")
  local performance = window.performance
  assert(performance == window.performance, "Window.performance preserves identity")
  local firstPerformanceTime = performance:now()
  local secondPerformanceTime = performance:now()
  assert(firstPerformanceTime >= 0 and secondPerformanceTime >= firstPerformanceTime,
    "Performance.now returns monotonic timestamps")
  assert(document:elementFromPoint(5, 6) == document.body,
    "Document.elementFromPoint returns the shared hit-test target")
  assert(document:elementFromPoint(-1, 6) == nil,
    "Document.elementFromPoint returns nil outside the viewport")
  local pointLayers = document:elementsFromPoint(5, 6)
  assert(#pointLayers == 2 and pointLayers[1] == document.body and pointLayers[2] == document.documentElement,
    "Document.elementsFromPoint preserves front-to-back hit order")
  assert(#document:elementsFromPoint(800, 6) == 0 and #document:elementsFromPoint(5, 600) == 0,
    "Document.elementsFromPoint returns an empty sequence outside the viewport")
  assert(window.innerWidth == 800 and window.outerWidth == 800
    and window.innerHeight == 600 and window.outerHeight == 600,
    "Window inner and outer dimensions reflect the Engine viewport")
  assert(window.scrollX == 12 and window.pageXOffset == 12
    and window.scrollY == 34 and window.pageYOffset == 34,
    "Window scroll offsets and page offset aliases read the Engine root scroll")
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

  local location = window.location
  assert(location == window.location)
  assert(location.href == "https://aurora.test/bindings.html")
  assert(location.origin == "https://aurora.test")
  assert(location.pathname == "/bindings.html")
  assert(location.search == "" and location.hash == "")
  location.href = "https://aurora.test/section/page?mode=lua#start"
  assert(location.href == "https://aurora.test/section/page?mode=lua#start")
  assert(location.pathname == "/section/page" and location.search == "?mode=lua" and location.hash == "#start")
  location.pathname = "/section/path-setter"
  location.search = "?mode=setter"
  location.hash = "#fragment-setter"
  assert(location.href == "https://aurora.test/section/path-setter?mode=setter#fragment-setter"
    and location.pathname == "/section/path-setter" and location.search == "?mode=setter"
    and location.hash == "#fragment-setter",
    "Location component setters update the virtual URL through navigation")
  location:assign("../next.html?from=lua")
  assert(location.href == "https://aurora.test/next.html?from=lua")
  location:replace("./replaced.html?from=lua#replace")
  assert(location.href == "https://aurora.test/replaced.html?from=lua#replace")
  location:reload()

  local history = window.history
  local historyLength = history.length
  history:pushState("lua-state", "title", "#lua-state")
  assert(history.length == historyLength + 1 and history.state == "lua-state"
    and location.hash == "#lua-state", "Window.history exposes a shared History facade")
  history:replaceState(12.5, "title")
  assert(history.state == 12.5, "History.state preserves finite numbers")
  history:replaceState(false, "title")
  assert(history.state == false, "History.state preserves booleans")
  local rejectsTableHistoryState = pcall(function() history:pushState({ nested = true }, "title") end)
  local rejectsNonfiniteHistoryState = pcall(function() history:replaceState(0 / 0, "title") end)
  assert(not rejectsTableHistoryState and not rejectsNonfiniteHistoryState
    and history.length == historyLength + 1 and history.state == false,
    "History rejects uncloneable tables and non-finite numbers before mutation")
  history:replaceState("lua-state", "title")
  history:replaceState("replaced-state", "title", "?history=updated")
  assert(history.length == historyLength + 1 and history.state == "replaced-state"
    and location.search == "?history=updated", "History replaces state and URL in place")
  history:back()
  assert(history.state == nil, "History traversal restores the previous entry state")
  history:forward()
  assert(history.state == "replaced-state" and location.search == "?history=updated",
    "History.forward restores the replaced entry")

  assert(navigator == window.navigator
    and navigator.userAgent == "AuroraEngine/1.0 (Motor de renderizado propio)"
    and navigator.language == "es" and navigator.languages[1] == "es"
    and navigator.platform == "AuroraSandbox",
    "Navigator exposes the shared QuickJS-compatible readonly fields")
  assert(navigator:sendBeacon("/metrics") == 0,
    "Navigator.sendBeacon remains a documented no-op")
  local popState = PopStateEvent("popstate", { state = "from-lua" })
  assert(popState.state == "from-lua" and not popState.bubbles and not popState.cancelable,
    "PopStateEvent exposes bounded state and non-bubbling defaults")
  local hashChange = HashChangeEvent("hashchange", { oldURL = "https://aurora.test/#old", newURL = "https://aurora.test/#new" })
  assert(hashChange.oldURL == "https://aurora.test/#old" and hashChange.newURL == "https://aurora.test/#new"
    and not hashChange.bubbles and not hashChange.cancelable,
    "HashChangeEvent exposes readonly URL fields with non-bubbling defaults")

  local parsed = URL("../next?q=two#anchor", "https://aurora.test/dir/current.html")
  assert(parsed.href == "https://aurora.test/next?q=two#anchor")
  assert(parsed.origin == "https://aurora.test" and parsed.pathname == "/next")
  assert(parsed.search == "?q=two" and parsed.hash == "#anchor")
  parsed.pathname = "/updated path"
  parsed.search = "?mode=lua"
  parsed.hash = "#end"
  parsed.protocol = "http:"
  assert(parsed.href == "http://aurora.test/updated%20path?mode=lua#end")
  assert(parsed:toString() == parsed.href and parsed:toJSON() == parsed.href)
  assert(not pcall(function() URL("relative/path") end))
  assert(not pcall(function() URL("relative/path", "not a base") end))
  local oversizedUrl = string.rep("a", 1000001)
  assert(not pcall(function() URL(oversizedUrl) end))
  assert(not pcall(function() URL("next", oversizedUrl) end))
  local params = URLSearchParams("a=1&a=2&q=hello+world")
  assert(params:get("q") == "hello world")
  assert(#params:getAll("a") == 2 and params:has("a"))
  params:append("q", "plus one")
  params:set("a", "3")
  assert(params:toString() == "a=3&q=hello+world&q=plus+one")
  params:delete("a")
  assert(not params:has("a") and #params:getAll("a") == 0)
  local orderedParams = URLSearchParams("b=2&a=1&b=3")
  local keys, values, entries = orderedParams:keys(), orderedParams:values(), orderedParams:entries()
  assert(#keys == 3 and keys[1] == "b" and keys[2] == "a" and keys[3] == "b")
  assert(#values == 3 and values[1] == "2" and values[2] == "1" and values[3] == "3")
  assert(#entries == 3 and entries[1][1] == "b" and entries[1][2] == "2"
    and entries[2][1] == "a" and entries[2][2] == "1"
    and entries[3][1] == "b" and entries[3][2] == "3")
  local sortableParams = URLSearchParams("z=1&a=2")
  sortableParams:sort()
  assert(sortableParams:toString() == "a=2&z=1")
  assert(not pcall(function() URLSearchParams(oversizedUrl) end))
  local liveParams = parsed.searchParams
  assert(liveParams == parsed.searchParams)
  liveParams:append("from", "params")
  assert(parsed.search == "?mode=lua&from=params")
  parsed.search = "?reset=yes"
  assert(liveParams:get("reset") == "yes" and not liveParams:has("from"))
  local formData = FormData()
  formData:append("name", "Ada")
  formData:append("tag", "lua")
  formData:append("tag", "aurora")
  assert(formData:get("name") == "Ada" and #formData:getAll("tag") == 2)
  local formKeys, formValues, formEntries = formData:keys(), formData:values(), formData:entries()
  assert(#formKeys == 3 and formKeys[1] == "name" and formKeys[2] == "tag" and formKeys[3] == "tag")
  assert(#formValues == 3 and formValues[1] == "Ada" and formValues[2] == "lua" and formValues[3] == "aurora")
  assert(#formEntries == 3 and formEntries[2][1] == "tag" and formEntries[2][2] == "lua")
  formData:set("tag", "polyglot")
  assert(#formData:getAll("tag") == 1 and formData:get("tag") == "polyglot")
  assert(formEntries[2][2] == "lua" and formEntries[3][2] == "aurora",
    "FormData entries returns a snapshot that survives later mutation")
  formData:delete("tag")
  assert(not formData:has("tag"))
  assert(#formData:keys() == 1 and #formData:values() == 1 and #formData:entries() == 1)
  assert(#formDataEntryLimit:keys() == 1365 and #formDataEntryLimit:values() == 1365)
  assert(#formDataEntryLimit:entries() == 1365)
  formDataEntryLimit:append("last", "v")
  assert(#formDataEntryLimit:keys() == 1366 and #formDataEntryLimit:values() == 1366)
  local formEntriesOk, formEntriesError = pcall(function() return formDataEntryLimit:entries() end)
  assert(not formEntriesOk and string.find(formEntriesError, "4096-item limit", 1, true),
    "FormData entries rejects nested results over the host sequence quota before returning a partial list")
  local form = document:createElement("form")
  form.id = "lua-form-data-owner"
  local formContainer = document:createElement("section")
  formContainer:appendChild(form)
  local username = document:createElement("input")
  username:setAttribute("name", "username")
  username.value = "Ada"
  local accepted = document:createElement("input")
  accepted:setAttribute("name", "accepted")
  accepted:setAttribute("type", "checkbox")
  accepted.checked = true
  accepted:setAttribute("value", "yes")
  local ignoredSubmit = document:createElement("input")
  ignoredSubmit:setAttribute("name", "submit")
  ignoredSubmit:setAttribute("type", "submit")
  form:appendChild(username)
  form:appendChild(accepted)
  form:appendChild(ignoredSubmit)
  local externalEntry = document:createElement("input")
  externalEntry:setAttribute("form", "lua-form-data-owner")
  externalEntry:setAttribute("name", "external")
  externalEntry:setAttribute("value", "outside")
  formContainer:insertBefore(externalEntry, form)
  assert(ignoredSubmit:getAttribute("type") == "submit")
  assert(#form:querySelectorAll("input,select,textarea") == 3)
  local collected = FormData(form)
  assert(collected:get("username") == "Ada" and collected:get("accepted") == "yes"
    and collected:get("external") == "outside",
    "FormData includes external controls associated by form id in tree order")
  local collectedKeys = collected:keys()
  assert(collectedKeys[1] == "external" and collectedKeys[2] == "username" and collectedKeys[3] == "accepted",
    "FormData lists external controls in document tree order")
  assert(not collected:has("submit"))

  local resetContainer = document:createElement("section")
  local resetForm = document:createElement("form")
  resetForm.id = "lua-reset-owner"
  local resetInput = document:createElement("input")
  resetInput:setAttribute("value", "initial")
  local resetCheckbox = document:createElement("input")
  resetCheckbox:setAttribute("type", "checkbox")
  resetCheckbox:setAttribute("checked", "")
  resetContainer:appendChild(resetForm)
  resetForm:appendChild(resetInput)
  resetForm:appendChild(resetCheckbox)
  local resetExternal = document:createElement("input")
  resetExternal:setAttribute("form", "lua-reset-owner")
  resetExternal:setAttribute("value", "outside-initial")
  resetContainer:appendChild(resetExternal)
  local resetEvents = 0
  local resetBubbles = false
  local resetCancelable = false
  local resetValueDuringEvent = ""
  local resetExternalDuringEvent = ""
  local resetAncestorEvents = 0
  resetForm:addEventListener("reset", function(event)
    resetEvents = resetEvents + 1
    resetBubbles = event.bubbles
    resetCancelable = event.cancelable
    resetValueDuringEvent = resetInput.value
    resetExternalDuringEvent = resetExternal.value
  end)
  resetContainer:addEventListener("reset", function() resetAncestorEvents = resetAncestorEvents + 1 end)
  resetInput.value = "changed"
  resetCheckbox.checked = false
  resetExternal.value = "outside-changed"
  resetForm:reset()
  assert(resetInput.value == "initial" and resetCheckbox.checked and resetExternal.value == "outside-initial",
    "form reset restores descendant and external associated control state")
  assert(resetEvents == 1 and resetAncestorEvents == 1 and resetBubbles and resetCancelable,
    "form reset dispatches one bubbling, cancelable reset event: " ..
      tostring(resetEvents) .. "," .. tostring(resetAncestorEvents) .. "," .. tostring(resetBubbles) .. "," .. tostring(resetCancelable))
  assert(resetValueDuringEvent == "changed", "reset listeners run before the default restoration")
  assert(resetExternalDuringEvent == "outside-changed", "reset listeners run before restoring external controls")

  local canceledResetForm = document:createElement("form")
  local canceledResetInput = document:createElement("input")
  canceledResetInput:setAttribute("value", "initial")
  canceledResetForm:appendChild(canceledResetInput)
  canceledResetForm:addEventListener("reset", function(event) event:preventDefault() end)
  canceledResetInput.value = "preserved"
  canceledResetForm:reset()
  assert(canceledResetInput.value == "preserved", "preventDefault cancels the form reset")

  local nestedResetForm = document:createElement("form")
  local nestedResetCount = 0
  nestedResetForm:addEventListener("reset", function()
    nestedResetCount = nestedResetCount + 1
    nestedResetForm:reset()
  end, { once = true })
  nestedResetForm:reset()
  assert(nestedResetCount == 1, "a once reset listener is removed before a nested reset dispatch; observed " .. tostring(nestedResetCount))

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
  local dialog = document:createElement("dialog")
  assert(not dialog.open and not dialog:hasAttribute("open"))
  assert(dialog.returnValue == "")
  dialog.returnValue = "manual"
  assert(dialog.returnValue == "manual")
  dialog.open = true
  assert(dialog.open and dialog:hasAttribute("open") and dialog:getAttribute("open") == "")
  dialog.open = false
  assert(not dialog.open and not dialog:hasAttribute("open"))
  dialog:show()
  dialogCloseEvents = 0
  dialog:addEventListener("close", function(event)
    assert(not event.bubbles and not event.cancelable)
    dialogCloseEvents = dialogCloseEvents + 1
  end)
  dialog:close("accepted")
  assert(not dialog.open and dialogCloseEvents == 0 and dialog.returnValue == "accepted")
  dialog:close("ignored")
  assert(dialogCloseEvents == 0 and dialog.returnValue == "accepted")
  local nonDialogOpen = document:createElement("div")
  nonDialogOpen.open = true
  assert(not nonDialogOpen.open and not nonDialogOpen:hasAttribute("open"))
  nonDialogOpen:close("ignored")
  nonDialogOpen.returnValue = "ignored"
  assert(nonDialogOpen.returnValue == "")
  local hiddenControl = document:createElement("div")
  assert(not hiddenControl.hidden and not hiddenControl:hasAttribute("hidden"))
  hiddenControl.hidden = true
  assert(hiddenControl.hidden and hiddenControl:hasAttribute("hidden") and hiddenControl:getAttribute("hidden") == "")
  hiddenControl.hidden = false
  assert(not hiddenControl.hidden and not hiddenControl:hasAttribute("hidden"))
  local focusA = document:createElement("button")
  local focusB = document:createElement("button")
  document.body:appendChild(focusA)
  document.body:appendChild(focusB)
  focusA:focus()
  assert(document.activeElement == focusA, "Element.focus updates Document.activeElement")
  focusB:focus()
  focusA:blur()
  assert(document.activeElement == focusB, "blurring another element preserves the current focus")
  focusB:blur()
  assert(document.activeElement == document.body, "Element.blur clears focus and restores the body as activeElement")
`;

assert.equal(await runtime.execute(source, 'lua-bindings.lua'), true, errors.map(String).join('\n'));
const geometryBudget = runtime.geometryBudget;
runtime.geometryBudget = { maxWork: 65536, maxResults: 0 };
assert.equal(await runtime.execute(`
  local rectsOk, rectsError = pcall(function() return rectTarget:getClientRects() end)
  assert(not rectsOk and tostring(rectsError):find("Element.getClientRects exceeded geometry results budget (0)", 1, true))
  local unionOk, unionError = pcall(function() return rectTarget:getBoundingClientRect() end)
  assert(not unionOk and tostring(unionError):find("Element.getBoundingClientRect exceeded geometry results budget (0)", 1, true))
`, 'lua-geometry-result-budget.lua'), true, errors.map(String).join('\n'));
runtime.geometryBudget = geometryBudget;
assert.equal(await runtime.execute(`
  local recovered = rectTarget:getClientRects()
  assert(#recovered == 1 and recovered[1].width == 30)
  assert(rectTarget:getBoundingClientRect().width == 30)
`, 'lua-geometry-budget-recovery.lua'), true, errors.map(String).join('\n'));
const scrollCallStart = elementScrollCalls.length;
assert.equal(await runtime.execute(`
  scrollFixture:scroll(9)
  assert(scrollFixture.scrollLeft == 9 and scrollFixture.scrollTop == 4,
    'Element.scroll accepts one coordinate and preserves the omitted axis')
  scrollFixture:scroll()
  scrollFixture:scrollTo(12, 6)
  assert(scrollFixture.scrollLeft == 12 and scrollFixture.scrollTop == 6)
  local noScrollBox = document:createElement('div')
  noScrollBox:scroll(5, 7)
`, 'lua-element-scroll-alias.lua'), true, errors.map(String).join('\n'));
assert.deepEqual(elementScrollCalls.slice(scrollCallStart).map(({ x, y }) => [x, y]), [[9, 4], [9, 4], [12, 6]]);
assert.equal(WEB_API_IMPLEMENTATIONS['Element.scroll'], WEB_API_IMPLEMENTATIONS['Element.scrollTo'],
  'Lua scroll and scrollTo share the same absolute-position binding');
layoutFlushCalls = 0;
assert.equal(await runtime.execute(`
  local ok, message = pcall(function() return innerTextOverflowFixture.innerText end)
  assert(not ok and string.find(message, '5242880-byte source text limit', 1, true),
    'oversized innerText source is rejected by the shared byte preflight')
`, 'lua-inner-text-source-limit.lua'), true, errors.map(String).join('\n'));
assert.equal(layoutFlushCalls, 0, 'innerText rejects oversized source text before flushing layout');
const imageSequenceLimitHost = document.createElement('div');
for (let index = 0; index <= MAX_LUA_HOST_SEQUENCE_LENGTH; index++) {
  imageSequenceLimitHost.appendChild(document.createElement('img'));
}
body.appendChild(imageSequenceLimitHost);
assert.equal(await runtime.execute(`
  local ok, err = pcall(function() return document.images end)
  assert(not ok and tostring(err):find("${MAX_LUA_HOST_SEQUENCE_LENGTH}-item sequence limit", 1, true))
`, 'lua-document-images-sequence-limit.lua'), true, errors.map(String).join('\n'));
body.removeChild(imageSequenceLimitHost);
const closeEventTimer = lastScheduledTimeout;
const closeEventCallback = timers.get(closeEventTimer);
assert.ok(closeEventCallback, 'dialog close queues its event as a task');
timers.delete(closeEventTimer);
closeEventCallback();
assert.equal(await runtime.execute('assert(dialogCloseEvents == 1)', 'lua-dialog-close-event-task.lua'), true,
  errors.map(String).join('\n'));
assert.deepEqual(elementFromPointCalls, [{ clientX: 5, clientY: 6, docX: 17, docY: 40 }],
  'Document.elementFromPoint forwards viewport coordinates and root scroll to the shared hit tester');
assert.deepEqual(elementsFromPointCalls, [{ clientX: 5, clientY: 6, docX: 17, docY: 40 }],
  'Document.elementsFromPoint forwards viewport coordinates and root scroll to the shared hit tester');
const previousHits = engine.input.hits;
engine.input.hits = () => Array.from({ length: MAX_LUA_HOST_SEQUENCE_LENGTH + 1 }, () => ({ element: body }));
assert.equal(await runtime.execute(`
  local ok, err = pcall(function() document:elementsFromPoint(5, 6) end)
  assert(not ok and tostring(err):find("${MAX_LUA_HOST_SEQUENCE_LENGTH}-item limit", 1, true))
`, 'lua-elements-from-point-sequence-limit.lua'), true, errors.map(String).join('\n'));
engine.input.hits = previousHits;
assert.equal(errors.length, 0, errors.map(String).join('\n'));
assert.deepEqual(engine.navigations, [
  'https://aurora.test/section/page?mode=lua#start',
  'https://aurora.test/section/path-setter?mode=lua#start',
  'https://aurora.test/section/path-setter?mode=setter#start',
  'https://aurora.test/section/path-setter?mode=setter#fragment-setter',
  'https://aurora.test/next.html?from=lua',
  'https://aurora.test/replaced.html?from=lua#replace',
]);
assert.equal(engine.reloads, 1);
const normalizeSource = `
  local root = document:createElement("div")
  local leadingEmpty = document:createTextNode("")
  local first = document:createTextNode("a")
  local middleEmpty = document:createTextNode("")
  local second = document:createTextNode("b")
  local marker = document:createComment("break")
  local third = document:createTextNode("c")
  local fourth = document:createTextNode("d")
  local nested = document:createElement("span")
  local nestedEmpty = document:createTextNode("")
  local nestedFirst = document:createTextNode("n")
  local nestedSecond = document:createTextNode("m")
  nested:appendChild(nestedEmpty)
  nested:appendChild(nestedFirst)
  nested:appendChild(nestedSecond)
  root:appendChild(leadingEmpty)
  root:appendChild(first)
  root:appendChild(middleEmpty)
  root:appendChild(second)
  root:appendChild(marker)
  root:appendChild(third)
  root:appendChild(fourth)
  root:appendChild(nested)
  local observer = MutationObserver(function() end)
  observer:observe(root, {
    childList = true, characterData = true, characterDataOldValue = true, subtree = true,
  })
  document.body:appendChild(root)
  root:normalize()
  local records = observer:takeRecords()
  assert(root.firstChild == first and first.textContent == "ab")
  assert(leadingEmpty.parentNode == nil and middleEmpty.parentNode == nil and second.parentNode == nil)
  assert(first.nextSibling == marker and marker.nextSibling == third)
  assert(third.textContent == "cd" and third.nextSibling == nested)
  assert(fourth.parentNode == nil and nestedEmpty.parentNode == nil and nestedSecond.parentNode == nil)
  assert(nested.firstChild == nestedFirst and nestedFirst.textContent == "nm" and nestedFirst.nextSibling == nil)
  assert(#records == 9, "normalize queues each text removal and data merge")
  assert(records[1].type == "childList" and records[1].removedNodes[1] == leadingEmpty)
  assert(records[1].previousSibling == nil and records[1].nextSibling == first)
  assert(records[2].removedNodes[1] == middleEmpty and records[2].previousSibling == first and records[2].nextSibling == second)
  assert(records[3].type == "characterData" and records[3].target == first and records[3].oldValue == "a")
  assert(records[4].removedNodes[1] == second and records[4].previousSibling == first and records[4].nextSibling == marker)
  assert(records[5].type == "characterData" and records[5].target == third and records[5].oldValue == "c")
  assert(records[6].removedNodes[1] == fourth and records[6].previousSibling == third and records[6].nextSibling == nested)
  assert(records[7].removedNodes[1] == nestedEmpty and records[7].nextSibling == nestedFirst)
  assert(records[8].type == "characterData" and records[8].target == nestedFirst and records[8].oldValue == "n")
  assert(records[9].removedNodes[1] == nestedSecond and records[9].previousSibling == nestedFirst)
  observer:disconnect()

  local loneText = document:createTextNode("unchanged")
  loneText:normalize()
  local loneComment = document:createComment("unchanged")
  loneComment:normalize()
  assert(loneText.parentNode == nil and loneText.textContent == "unchanged")
  assert(loneComment.parentNode == nil and loneComment.textContent == "unchanged")

  assert(normalizeNodeBoundary:hasChildNodes())
  normalizeNodeBoundary:normalize()
  assert(not normalizeNodeBoundary:hasChildNodes(), "65,536 descendant nodes are accepted")
  local byteBoundaryText = normalizeByteBoundary.firstChild
  normalizeByteBoundary:normalize()
  assert(normalizeByteBoundary.firstChild == byteBoundaryText, "exactly 5 MiB of Text data is accepted")

  local firstOverflowNode = normalizeNodeOverflow.firstChild
  local lastOverflowNode = normalizeNodeOverflow.lastChild
  assert(not pcall(function() normalizeNodeOverflow:normalize() end), "65,537 descendant nodes overflow")
  assert(normalizeNodeOverflow.firstChild == firstOverflowNode and normalizeNodeOverflow.lastChild == lastOverflowNode)
  assert(firstOverflowNode.textContent == "", "node-count overflow is atomic")

  local firstOverflowText = normalizeByteOverflow.firstChild
  local secondOverflowText = firstOverflowText.nextSibling
  local lastOverflowText = normalizeByteOverflow.lastChild
  assert(not pcall(function() normalizeByteOverflow:normalize() end), "more than 5 MiB of Text data overflows")
  assert(normalizeByteOverflow.firstChild == firstOverflowText)
  assert(firstOverflowText.nextSibling == secondOverflowText and secondOverflowText.nextSibling == lastOverflowText)
  assert(firstOverflowText.textContent == "left" and secondOverflowText.textContent == "right",
    "Text-byte overflow leaves earlier merge candidates untouched")
`;
const beforeNormalizeInvalidations = engine.layoutInvalidations;
assert.equal(await runtime.execute(normalizeSource, 'lua-normalize.lua'), true, errors.map(String).join('\n'));
assert.equal(errors.length, 0, errors.map(String).join('\n'));
assert.equal(engine.layoutInvalidations - beforeNormalizeInvalidations, 2,
  'normalize invalidates layout once for each changed parent');
const equalitySource = `
  local left = document:createElement("article")
  local right = document:createElement("article")
  left:setAttribute("data-z", "last")
  left:setAttribute("data-a", "first")
  right:setAttribute("data-a", "first")
  right:setAttribute("data-z", "last")
  local leftNested = document:createElement("span")
  local rightNested = document:createElement("span")
  leftNested:appendChild(document:createTextNode("same"))
  leftNested:appendChild(document:createComment("mark"))
  rightNested:appendChild(document:createTextNode("same"))
  rightNested:appendChild(document:createComment("mark"))
  left:appendChild(leftNested)
  right:appendChild(rightNested)
  assert(left ~= right and left:isEqualNode(right),
    "isEqualNode compares nested structure and unordered attributes")
  rightNested.lastChild.textContent = "different"
  assert(not left:isEqualNode(right), "nested Comment data differences are detected")
  rightNested.lastChild.textContent = "mark"
  rightNested.firstChild.textContent = "different"
  assert(not left:isEqualNode(right), "nested Text data differences are detected")
  rightNested.firstChild.textContent = "same"
  right:setAttribute("data-z", "changed")
  assert(not left:isEqualNode(right), "attribute value differences are detected")
  right:setAttribute("data-z", "last")
  assert(not left:isEqualNode(nil), "isEqualNode(null) is false")
  assert(equalityAttributePrefixLeft:isEqualNode(equalityAttributePrefixRight),
    "attribute prefixes are ignored when namespace and local name match")
  assert(not equalityAttributePrefixLeft:isEqualNode(equalityAttributeNamespaceMismatch),
    "attribute namespace differences are detected")
  assert(equalityDuplicateAttributesLeft:isEqualNode(equalityDuplicateAttributesRight),
    "attribute equality preserves duplicate namespace/local-name values as a multiset")

  local sameText = document:createTextNode("text")
  local otherText = document:createTextNode("text")
  local differentText = document:createTextNode("other")
  local sameComment = document:createComment("comment")
  assert(sameText:isEqualNode(otherText) and not sameText:isEqualNode(differentText))
  assert(not sameText:isEqualNode(sameComment), "different node types are unequal")

  assert(equalityNodeBoundaryLeft:isEqualNode(equalityNodeBoundaryRight),
    "exactly 65,536 nodes are accepted")
  assert(equalityByteBoundaryLeft:isEqualNode(equalityByteBoundaryRight),
    "exactly 5 MiB of compared UTF-8 strings are accepted")
  local nodeOverflowOk, nodeOverflowError = pcall(function()
    equalityNodeOverflow:isEqualNode(document:createElement("div"))
  end)
  assert(not nodeOverflowOk and string.find(nodeOverflowError, "item work limit", 1, true),
    "65,537 nodes are rejected by the equality work budget")
  local attributeOverflowOk, attributeOverflowError = pcall(function()
    equalityAttributeOverflow:isEqualNode(document:createElement("div"))
  end)
  assert(not attributeOverflowOk and string.find(attributeOverflowError, "item work limit", 1, true),
    "attributes count toward the equality work budget")
  local byteOverflowOk, byteOverflowError = pcall(function()
    equalityByteOverflow:isEqualNode(document:createTextNode(""))
  end)
  assert(not byteOverflowOk and string.find(byteOverflowError, "UTF-8 string limit", 1, true),
    "more than 5 MiB of compared strings are rejected")
`;
assert.equal(await runtime.execute(equalitySource, 'lua-node-is-equal.lua'), true, errors.map(String).join('\n'));
assert.equal(errors.length, 0, errors.map(String).join('\n'));
const cloneSource = `
  assert(document.ownerDocument == nil, "Document.ownerDocument is nil")
  assert(cloneTextFixture.ownerDocument == document and cloneCommentFixture.ownerDocument == document,
    "detached Text and Comment retain the creating Document")
  assert(cloneFragmentFixture.ownerDocument == document, "detached DocumentFragment retains its owner Document")
  local source = document:createElement("div")
  assert(source.ownerDocument == document, "detached Element retains its owner Document")
  source:setAttribute("data-root", "before")
  source.style:setProperty("color", "red")
  local sourceChild = document:createElement("span")
  sourceChild:setAttribute("data-child", "original")
  sourceChild:appendChild(document:createTextNode("nested text"))
  source:appendChild(sourceChild)
  source:addEventListener("clone-test", function() end)
  local observer = MutationObserver(function() end)
  observer:observe(source, { attributes = true, childList = true, characterData = true, subtree = true })
  local shallow = source:cloneNode()
  assert(shallow ~= source and shallow:getAttribute("data-root") == "before")
  assert(not shallow:hasChildNodes(), "cloneNode() is shallow by default")
  assert(shallow.ownerDocument == document, "shallow Element clone retains its owner Document")
  local deep = source:cloneNode(true)
  assert(deep ~= source and deep.firstChild ~= sourceChild and deep.firstChild.firstChild ~= sourceChild.firstChild)
  assert(deep.firstChild.firstChild.textContent == "nested text")
  assert(deep.ownerDocument == document and deep.firstChild.ownerDocument == document and
    deep.firstChild.firstChild.ownerDocument == document,
    "deep Element clone and descendants retain their owner Document")
  deep:setAttribute("data-root", "copy")
  deep.firstChild:setAttribute("data-child", "copy")
  deep.firstChild.firstChild.textContent = "clone text"
  deep.style:setProperty("color", "blue")
  assert(source:getAttribute("data-root") == "before" and sourceChild:getAttribute("data-child") == "original")
  assert(sourceChild.firstChild.textContent == "nested text" and source.style:getPropertyValue("color") == "red")
  assert(#observer:takeRecords() == 0, "clone operations do not queue mutation records on the source tree")
  observer:disconnect()

  clonedTextFixture = cloneTextFixture:cloneNode()
  clonedCommentFixture = cloneCommentFixture:cloneNode()
  clonedFragmentFixture = cloneFragmentFixture:cloneNode(true)
  clonedDoctypeFixture = cloneDoctypeFixture:cloneNode()
  assert(clonedTextFixture ~= cloneTextFixture and clonedTextFixture.textContent == "text source")
  assert(clonedCommentFixture ~= cloneCommentFixture and clonedCommentFixture.textContent == "comment source")
  assert(clonedTextFixture.ownerDocument == document and clonedCommentFixture.ownerDocument == document)
  assert(clonedFragmentFixture ~= cloneFragmentFixture and clonedFragmentFixture.firstChild ~= cloneFragmentFixture.firstChild)
  assert(clonedFragmentFixture.ownerDocument == document and clonedFragmentFixture.firstChild.ownerDocument == document)
  assert(clonedFragmentFixture.firstChild.textContent == "fragment text")
  clonedFragmentFixture.firstChild.textContent = "changed fragment copy"
  assert(cloneFragmentFixture.firstChild.textContent == "fragment text")
  assert(clonedDoctypeFixture ~= cloneDoctypeFixture and clonedDoctypeFixture.nodeType == 10)
  assert(clonedDoctypeFixture.ownerDocument == document)

  clonedCacheFixture = cloneCacheFixture:cloneNode()
  assert(clonedCacheFixture.value == "live value" and not clonedCacheFixture.checked and clonedCacheFixture.disabled,
    "Element clones retain live form state")
  assert(clonedCacheFixture.style:getPropertyValue("color") == "red")
  clonedCacheFixture.style:setProperty("color", "blue")
  clonedCacheFixture.value = "changed copy"
  assert(cloneCacheFixture.style:getPropertyValue("color") == "red" and cloneCacheFixture.value == "live value",
    "cloned style and form state are independent")

  clonedDocumentShallow = cloneDocumentFixture:cloneNode()
  clonedDocumentDeep = cloneDocumentFixture:cloneNode(true)
  assert(clonedDocumentShallow.ownerDocument == nil and clonedDocumentDeep.ownerDocument == nil,
    "Document clones expose a nil ownerDocument")
  assert(not clonedDocumentShallow:hasChildNodes() and clonedDocumentShallow.documentElement == nil and
    clonedDocumentShallow.head == nil and clonedDocumentShallow.body == nil,
    "a shallow Document clone has no original document pointers")
  assert(clonedDocumentDeep ~= cloneDocumentFixture and clonedDocumentDeep.documentElement ~= cloneDocumentFixture.documentElement)
  assert(clonedDocumentDeep.head.parentNode == clonedDocumentDeep.documentElement and
    clonedDocumentDeep.body.parentNode == clonedDocumentDeep.documentElement)
  assert(clonedDocumentDeep.documentElement.ownerDocument == clonedDocumentDeep and
    clonedDocumentDeep.head.ownerDocument == clonedDocumentDeep and clonedDocumentDeep.body.ownerDocument == clonedDocumentDeep)
  assert(clonedDocumentDeep.title == "cloned document title" and clonedDocumentDeep.readyState == "complete")

  clonedNodeBoundary = equalityNodeBoundaryLeft:cloneNode(true)
  assert(clonedNodeBoundary:hasChildNodes(), "exactly 65,536 cloned nodes are accepted")
  local firstOverflowNode = equalityNodeOverflow.firstChild
  local lastOverflowNode = equalityNodeOverflow.lastChild
  local nodeOverflowOk, nodeOverflowError = pcall(function() equalityNodeOverflow:cloneNode(true) end)
  assert(not nodeOverflowOk and string.find(nodeOverflowError, "item work limit", 1, true),
    "65,537 cloned nodes overflow before allocation")
  assert(equalityNodeOverflow.firstChild == firstOverflowNode and equalityNodeOverflow.lastChild == lastOverflowNode)
  local shallowOverflow = equalityNodeOverflow:cloneNode()
  assert(not shallowOverflow:hasChildNodes(), "shallow clones do not preflight omitted descendants")
  local attrOverflowOk, attrOverflowError = pcall(function() equalityAttributeOverflow:cloneNode() end)
  assert(not attrOverflowOk and string.find(attrOverflowError, "item work limit", 1, true),
    "attribute entries count toward the clone work budget")
  local classOverflowOk, classOverflowError = pcall(function() cloneClassOverflowFixture:cloneNode() end)
  assert(not classOverflowOk and string.find(classOverflowError, "item work limit", 1, true),
    "class tokens count toward the clone work budget")
  local styleOverflowOk, styleOverflowError = pcall(function() cloneStyleOverflowFixture:cloneNode() end)
  assert(not styleOverflowOk and string.find(styleOverflowError, "item work limit", 1, true),
    "style entries count toward the clone work budget before listing them")
  clonedByteBoundary = cloneByteBoundaryFixture:cloneNode()
  assert(clonedByteBoundary ~= cloneByteBoundaryFixture, "exactly 5 MiB of Text data is accepted")
  local byteOverflowOk, byteOverflowError = pcall(function() cloneByteOverflowText:cloneNode() end)
  assert(not byteOverflowOk and string.find(byteOverflowError, "UTF-8 clone data limit", 1, true),
    "more than 5 MiB of cloned data overflows")
  local byteShallow = cloneByteOverflowParent:cloneNode()
  assert(not byteShallow:hasChildNodes(), "shallow clone omits over-limit descendant data")
  assert(not pcall(function() cloneByteOverflowParent:cloneNode(true) end),
    "deep clone preflights descendant data before copying")
`;
assert.equal(await runtime.execute(cloneSource, 'lua-node-clone.lua'), true, errors.map(String).join('\n'));
assert.equal(errors.length, 0, errors.map(String).join('\n'));
const getClonedLuaNode = (name: string): any => {
  const module = runtimeInternals.module;
  const state = runtimeInternals.state;
  runtimeInternals.withCString(name, (pointer: number) => module._lua_getglobal(state, pointer));
  try { return runtimeInternals.readHostObject(state, -1, 'Node'); }
  finally { module._lua_settop(state, 0); }
};
assert.equal(getClonedLuaNode('clonedTextFixture').ownerDocument, document);
assert.equal(getClonedLuaNode('clonedCommentFixture').ownerDocument, document);
const clonedFragmentHost = getClonedLuaNode('clonedFragmentFixture');
assert.equal(clonedFragmentHost.ownerDocument, document);
assert.equal(clonedFragmentHost.firstChild.ownerDocument, document);
assert.equal(getClonedLuaNode('clonedDoctypeFixture').ownerDocument, document);
const clonedNodeBoundaryHost = getClonedLuaNode('clonedNodeBoundary');
assert.equal(clonedNodeBoundaryHost.childNodes.length, 65_535);
assert.notEqual(clonedNodeBoundaryHost.firstChild, equalityNodeBoundaryLeft.firstChild);
const clonedCacheHost = getClonedLuaNode('clonedCacheFixture');
assert.equal(clonedCacheHost.ownerDocument, document);
assert.equal(clonedCacheHost._engine, null);
assert.equal(clonedCacheHost._listeners, null);
assert.equal(clonedCacheHost._computedStyle, undefined);
assert.equal(clonedCacheHost._boxes, undefined);
const clonedDocumentHost = getClonedLuaNode('clonedDocumentDeep');
assert.equal(clonedDocumentHost.ownerDocument, clonedDocumentHost);
assert.equal(clonedDocumentHost.documentElement.ownerDocument, clonedDocumentHost);
const ownerDocumentRoot = document.createElement('div');
const ownerDocumentFirst = document.createTextNode('left');
const ownerDocumentSecond = document.createTextNode('right');
ownerDocumentRoot.appendChild(ownerDocumentFirst);
ownerDocumentRoot.appendChild(ownerDocumentSecond);
ownerDocumentRoot.normalize();
assert.equal(ownerDocumentFirst.ownerDocument, document);
assert.equal(ownerDocumentSecond.ownerDocument, document, 'removed Text nodes retain their ownerDocument');
const mutationSource = `
  mutationDeliveryCount = 0
  mutationObserverMatches = false
  mutationRecords = {}
  observer = MutationObserver(function(records, deliveredObserver)
    mutationObserverMatches = deliveredObserver == observer
    for _, record in ipairs(records) do
      mutationDeliveryCount = mutationDeliveryCount + 1
      mutationRecords[#mutationRecords + 1] = record
    end
  end)
  observer:observe(document.body, {
    childList = true, subtree = true, attributes = true,
    attributeOldValue = true, attributeFilter = { "data-state" },
  })
  local watched = document:createElement("div")
  document.body:appendChild(watched)
  watched:setAttribute("data-state", "ready")
  watched:setAttribute("class", "filtered")
  watched:setAttribute("data-state", "done")
  local takenObserver = MutationObserver(function() error("takeRecords must drain before callback") end)
  takenObserver:observe(watched, { attributes = true })
  watched:setAttribute("data-now", "yes")
  local taken = takenObserver:takeRecords()
  assert(#taken == 1 and taken[1].type == "attributes")
  assert(taken[1].target == watched and taken[1].attributeName == "data-now")
  assert(taken[1].oldValue == nil and #taken[1].addedNodes == 0)
  takenObserver:disconnect()
  assert(not pcall(function() observer:observe(watched, {}) end))
  assert(not pcall(function() observer:observe(watched, { attributes = false, attributeOldValue = true }) end))
  assert(not pcall(function() observer:observe(watched, { characterData = false, characterDataOldValue = true }) end))
  assert(not pcall(function() observer:observe(watched, { attributes = true, attributeFilter = { 1 } }) end))
`;
assert.equal(await runtime.execute(mutationSource, 'lua-mutation-observer.lua'), true, errors.map(String).join('\n'));
assert.equal(errors.length, 0, errors.map(String).join('\n'));
await new Promise(resolve => setTimeout(resolve, 0));
const mutationAssertions = `
  assert(mutationObserverMatches and mutationDeliveryCount == 3)
  assert(mutationRecords[1].type == "childList" and mutationRecords[1].addedNodes[1].tagName == "div")
  assert(mutationRecords[2].type == "attributes" and mutationRecords[2].attributeName == "data-state")
  assert(mutationRecords[2].oldValue == nil and mutationRecords[3].oldValue == "ready")
`;
assert.equal(await runtime.execute(mutationAssertions, 'lua-mutation-observer-delivery.lua'), true, errors.map(String).join('\n'));
assert.equal(errors.length, 0, errors.map(String).join('\n'));
assert.equal(await runtime.execute('observer:disconnect()', 'lua-mutation-observer-disconnect.lua'), true, errors.map(String).join('\n'));
assert.equal(errors.length, 0, errors.map(String).join('\n'));

// Exercise the actual official Lua VM through the bounded production
  // Android recorder adapter (not a dummy canvas handle); native pixel
  // rendering and pointer input are separately exercised by Android CI.
  registerLuaCanvasBackend(engine, doc => androidLuaCanvasBackend(engine, doc));
  const canvasFixture = document.createElement('canvas');
  canvasFixture.setAttribute('width','96');
  canvasFixture.setAttribute('height','64');
  runtimeWithTestGlobals.setGlobal('canvasFixture',canvasFixture);
  assert.equal(await runtime.execute(`
    assert(type(canvasFixture)=="userdata" and canvasFixture.tagName=="canvas")
    assert(canvasFixture.width==96 and canvasFixture.height==64)
    assert(canvasFixture:getContext("webgl")==nil)
    canvasCtx=canvasFixture:getContext("2d")
    assert(type(canvasCtx)=="userdata" and canvasCtx.canvas==canvasFixture)
    assert(canvasCtx==canvasFixture:getContext("2d"))
    assert(not pcall(function() canvasCtx.canvas=document.body end))
    assert(not pcall(function() canvasFixture.width=999999 end))
    assert(canvasFixture.width==96)
    assert(not pcall(function() canvasCtx.fillStyle=7 end))
    assert(not pcall(function() canvasCtx:fillRect(0,0,96) end))
    assert(not pcall(function() canvasCtx:drawImage(canvasFixture,0,0) end))
    canvasCtx.fillStyle="#ff0000"
    canvasCtx:fillRect(0,0,96,64)
    assert(canvasCtx.fillStyle=="#ff0000")
  `,'lua-canvas-bindings.lua'),true,errors.map(String).join('\n'));
  assert.equal(errors.length,0,errors.map(String).join('\n'));
  const canvasRecorder= (canvasFixture as any)._androidCanvasRecorder;
  assert.ok(canvasRecorder,'actual Android Canvas recorder linked to DOM node');
  assert.ok(JSON.parse(canvasRecorder.toJSON()).some((command:any) => command.op==='rect'&&command.color==='#ff0000'&&command.width===96&&command.height===64),
    'Lua drawing is recorded in the genuine native display list');
  assert.equal(await runtime.execute(`
    canvasFixture.width=96
    assert(canvasCtx==canvasFixture:getContext("2d") and canvasCtx.fillStyle=="#000000")
    canvasFixture:setAttribute("height","32")
    assert(canvasFixture.height==32 and canvasCtx.canvas==canvasFixture)
  `,'lua-canvas-reset.lua'),true,errors.map(String).join('\n'));
  assert.equal(errors.length,0,errors.map(String).join('\n'));
  assert.equal(canvasRecorder.canvas.height,32);
  assert.equal(JSON.parse(canvasRecorder.toJSON()).some((command:any)=>command.color==='#ff0000'),false,
    'setting a canvas dimension resets its recorded pixels and state');
assert.equal(await runtime.execute(`
  disposedDialogFixture:show()
  disposedDialogFixture:close()
`, 'lua-dialog-close-dispose.lua'), true, errors.map(String).join('\n'));
const disposedCloseEventTimer = lastScheduledTimeout;
const disposedCloseEventCallback = timers.get(disposedCloseEventTimer);
assert.ok(disposedCloseEventCallback, 'dialog close queues an Engine task before runtime disposal');
runtime.dispose();
assert.equal((canvasFixture as any)._androidCanvasRecorder,null,'last Lua lease releases native surface');
assert.equal(canvasRecorder.canvas.width,0);
assert.equal(canvasRecorder.canvas.height,0);
assert.equal(timers.has(disposedCloseEventTimer), false, 'runtime disposal cancels queued dialog close tasks');
disposedCloseEventCallback();
assert.equal(disposedDialogCloseEvents, 0, 'disposed runtime does not dispatch its queued close event');
assert.equal(timers.size, 0);

let queuedMutationCount = 0;
let mutationOverflowCount = 0;
const quotaObserver = createMutationObserver(records => { queuedMutationCount += records.length; }, {
  maxQueuedRecords: 2,
  onOverflow: () => { mutationOverflowCount++; },
});
assert.equal(observeMutations(quotaObserver, body, { attributes: true }), true);
for (let index = 0; index < 5; index++) {
  queueMutationRecord({ type: 'attributes', target: body, attributeName: 'data-quota', oldValue: String(index) });
}
await new Promise(resolve => setTimeout(resolve, 0));
assert.equal(queuedMutationCount, 2, 'bounded observers retain no more records than their configured queue');
assert.equal(mutationOverflowCount, 1, 'a saturated observer reports the dropped records once per delivery batch');
for (let index = 0; index < 5; index++) {
  queueMutationRecord({ type: 'attributes', target: body, attributeName: 'data-quota', oldValue: String(index) });
}
assert.equal(takeMutationRecords(quotaObserver).length, 2, 'takeRecords drains the bounded queue synchronously');
assert.equal(mutationOverflowCount, 2, 'takeRecords reports overflow before its delivery microtask');
await new Promise(resolve => setTimeout(resolve, 0));
assert.equal(queuedMutationCount, 2, 'the scheduled delivery does not redeliver synchronously drained records');
assert.equal(mutationOverflowCount, 2, 'drained overflow is reported only once');
destroyMutationObserver(quotaObserver);

const sharedBudget = { maxQueuedRecords: 3, queuedRecords: 0 };
let firstSharedCount = 0;
let secondSharedCount = 0;
let sharedOverflowCount = 0;
const firstSharedObserver = createMutationObserver(records => { firstSharedCount += records.length; }, {
  maxQueuedRecords: 8, queueBudget: sharedBudget, onOverflow: () => { sharedOverflowCount++; },
});
const secondSharedObserver = createMutationObserver(records => { secondSharedCount += records.length; }, {
  maxQueuedRecords: 8, queueBudget: sharedBudget, onOverflow: () => { sharedOverflowCount++; },
});
assert.equal(observeMutations(firstSharedObserver, body, { attributes: true }), true);
assert.equal(observeMutations(secondSharedObserver, body, { attributes: true }), true);
for (let index = 0; index < 3; index++) {
  queueMutationRecord({ type: 'attributes', target: body, attributeName: 'data-shared', oldValue: String(index) });
}
await new Promise(resolve => setTimeout(resolve, 0));
assert.equal(firstSharedCount, 2);
assert.equal(secondSharedCount, 1);
assert.equal(sharedOverflowCount, 2, 'the per-runtime budget reports overflow for each saturated observer');
assert.equal(sharedBudget.queuedRecords, 0, 'delivery returns records to the shared runtime budget');
destroyMutationObserver(firstSharedObserver);
destroyMutationObserver(secondSharedObserver);

console.log('Lua Web IDL integrity, DOM bindings, MutationObserver records, and bounded queues passed');
