// The Linux guest is a bounded consumer of the same Web-IDL-inspired contract
// and native guest dispatcher used by Aurora's other language/host adapters.
// Never derive authority from the full IDL: every admitted name is explicit.
// A member absent from a future shared contract fails closed, rather than
// falling back to the broader Android dispatcher.
import { AURORA_WEB_IDL } from '../../src/engine/scripting/web-idl';

function contractMembers(interfaceName: string, kind: 'attribute' | 'operation' | 'writable'): Set<string> {
  const names = new Set<string>();
  const visited = new Set<string>();
  let current: string | undefined = interfaceName;
  while (current && !visited.has(current)) {
    const entry = AURORA_WEB_IDL.find(item => item.name === current);
    if (!entry) break;
    visited.add(current);
    if (kind === 'operation') {
      for (const op of entry.operations) if (!op.luaOnly) names.add(op.name);
    } else {
      for (const attr of entry.attributes) {
        if (kind === 'attribute' || (!attr.readonly && attr.setter)) names.add(attr.name);
      }
    }
    current = entry.inherits;
  }
  return names;
}
function explicit(interfaceName: string, kind: 'attribute' | 'operation' | 'writable', names: readonly string[]): Set<string> {
  const contract = contractMembers(interfaceName, kind);
  return new Set(names.filter(name => contract.has(name)));
}
function includes(
  interfaceName: string, kind: 'attribute' | 'operation' | 'writable', name: string,
): boolean {
  return explicit(interfaceName, kind, [name]).has(name);
}

const nodeReads = explicit('Element', 'attribute', [
  'nodeType','namespaceURI','localName','tagName','nodeName','id','className',
  'textContent','parentNode','parentElement','ownerDocument','isConnected',
  'firstChild','lastChild','nextSibling','previousSibling',
  'firstElementChild','lastElementChild','nextElementSibling','previousElementSibling',
  'childNodes','children',
]);
const documentReads = explicit('Document', 'attribute', [
  'documentElement','body','head','readyState','nodeType','nodeName',
  'firstChild','lastChild','childNodes',
]);
// Existing protocol-only metadata, not declared by the current shared IDL.
// These are compatibility exceptions, not inferred new interface permissions.
const documentProtocolReads = new Set([
  '__auroraNodeId','currentScript','URL','documentURI','defaultView','visibilityState','hidden',
]);
const documentQueries = explicit('Document', 'operation', ['getElementById','querySelector','querySelectorAll']);
const nodeQueries = explicit('Element', 'operation', ['querySelector','querySelectorAll','matches','closest']);
const nodeNoArgs = explicit('Element', 'operation', ['getBoundingClientRect','getRootNode','hasChildNodes']);
const nodeAttributes = explicit('Element', 'operation', ['getAttribute','hasAttribute']);
const collectionReads = explicit('Element', 'attribute', ['children','childNodes']);
const tokenReads = explicit('DOMTokenList', 'attribute', ['length','value']);
const tokenWrites = explicit('DOMTokenList', 'writable', ['value']);
const tokenCalls = explicit('DOMTokenList', 'operation', ['add','remove','contains','toggle','item','replace']);
const eventControls = explicit('Event', 'operation', ['preventDefault','stopPropagation','stopImmediatePropagation']);
const locationReads = explicit('Location', 'attribute', ['href','origin']);
const addListener = includes('EventTarget', 'operation', 'addEventListener');
const removeListener = includes('EventTarget', 'operation', 'removeEventListener');
const setTimer = includes('Window', 'operation', 'setTimeout');
const clearTimer = includes('Window', 'operation', 'clearTimeout');
const performanceNow = includes('Performance', 'operation', 'now');

const listenerTypes = new Set(['click','mousedown','mouseup','keydown','keyup','DOMContentLoaded','load','visibilitychange']);
const blocked = JSON.stringify({__auroraError:'Operation unavailable in the isolated Linux JS-1D pilot',__auroraErrorName:'NotSupportedError'});
const positiveId = (id: unknown) => typeof id === 'number' && Number.isSafeInteger(id) && id > 0;
const boundedString = (value: unknown, limit = 8192): value is string => typeof value === 'string' && value.length <= limit;
const scalar = (value: unknown) => value === null || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value) || boundedString(value);
const singleString = (args: unknown) => Array.isArray(args) && args.length === 1 && boundedString(args[0]);

// The trusted host captures one adapter per rendering context. This owns no
// DOM/guest state: the existing native document runtime owns that state and
// its original deadlines, memory limits, and destruction. This adapter
// admits bounded messages, then delegates every semantic operation to the
// authoritative shared native dispatcher. No second DOM implementation.
export function createLinuxGuestAdapter(dispatch: (request: string) => string): (raw: string) => string {
  return raw => {
    try {
      if (typeof raw !== 'string' || raw.length > 16 * 1024) return blocked;
      const r = JSON.parse(raw);
      if (!r || typeof r !== 'object' || Array.isArray(r) || typeof r.op !== 'string') return blocked;
      let ok = false;
      switch (r.op) {
        case 'document.get': ok = documentReads.has(r.key) || documentProtocolReads.has(r.key); break;
        case 'document.call':
          ok = documentQueries.has(r.method) && singleString(r.args); break;
        case 'node.get': case 'node.has':
          ok = positiveId(r.id) && nodeReads.has(r.key); break;
        case 'node.call':
          ok = positiveId(r.id) && Array.isArray(r.args) &&
            (nodeNoArgs.has(r.method) && r.args.length === 0 ||
             nodeQueries.has(r.method) && singleString(r.args) ||
             nodeAttributes.has(r.method) && r.args.length === 1 && ['class','id'].includes(r.args[0])); break;
        case 'collection.get':
          // Only existing per-document child collections. No form, storage,
          // URL queries or other live-collection carrier keys.
          // Shared native value() encodes an omitted sourceQuery as JSON null.
          ok = positiveId(r.id) && collectionReads.has(r.key) && (r.query === undefined || r.query === null); break;
        case 'classList.get': ok = positiveId(r.id) && tokenReads.has(r.key); break;
        case 'classList.set': ok = positiveId(r.id) && tokenWrites.has('value') && boundedString(r.value); break;
        case 'classList.call':
          ok = positiveId(r.id) && tokenCalls.has(r.method) && Array.isArray(r.args)
            && r.args.length <= 32 && r.args.every(scalar); break;
        case 'event.add':
          ok = addListener && positiveId(r.listenerId) && listenerTypes.has(r.type)
            && r.target === 'node' && (r.id === 0 || positiveId(r.id))
            && typeof r.capture === 'boolean' && typeof r.once === 'boolean'; break;
        case 'event.remove': ok = removeListener && positiveId(r.listenerId); break;
        case 'event.control': ok = positiveId(r.eventId) && eventControls.has(r.action); break;
        case 'timer.set':
          ok = setTimer && r.repeat === false && typeof r.delay === 'number' && Number.isFinite(r.delay) && r.delay >= 0 && r.delay <= 10000; break;
        case 'timer.clear': ok = clearTimer && positiveId(r.id); break;
        case 'performance.now': ok = performanceNow; break;
        case 'location.get': ok = locationReads.has(r.key); break;
      }
      // Forward exactly the parsed/re-serialized object, never an alternate
      // parse of unchecked bytes. The shared dispatcher independently
      // verifies owner-local identifiers and implements every operation.
      return ok ? dispatch(JSON.stringify(r)) : blocked;
    } catch {
      return blocked;
    }
  };
}
