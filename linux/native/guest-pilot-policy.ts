// Linux JS-1D fixture bridge. Reuse the Android guest's authoritative DOM dispatcher,
// but admit only the operations needed by this bounded loopback pilot.
// No network, CSSOM writes, storage, document construction, navigation, modules,
// synthetic dispatch or cross-window capabilities cross this gate.
const allowedRead = new Set(['nodeType','namespaceURI','localName','tagName','nodeName','id','className','textContent','parentNode','parentElement','ownerDocument','isConnected']);
const docRead = new Set(['__auroraNodeId','documentElement','body','head','readyState','currentScript','URL','documentURI','nodeType','nodeName','defaultView','visibilityState','hidden']);
const listMethods = new Set(['add','remove','contains','toggle','item','replace']);
const listenerTypes = new Set(['click','mousedown','mouseup','keydown','keyup','DOMContentLoaded','load','visibilitychange']);
const blocked = JSON.stringify({__auroraError:'Operation unavailable in the isolated Linux JS-1D pilot',__auroraErrorName:'NotSupportedError'});
const positiveId = (id: unknown) => typeof id === 'number' && Number.isSafeInteger(id) && id > 0;
const boundedString = (value: unknown, limit = 8192): value is string => typeof value === 'string' && value.length <= limit;
const scalar = (value: unknown) => value === null || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value) || boundedString(value);

export function linuxPilotPolicy(raw: string, dispatch: (request: string) => string): string {
  try {
    if (typeof raw !== 'string' || raw.length > 16 * 1024) return blocked;
    const r = JSON.parse(raw);
    if (!r || typeof r !== 'object' || Array.isArray(r) || typeof r.op !== 'string') return blocked;
    let ok = false;
    switch (r.op) {
      case 'document.get': ok = docRead.has(r.key); break;
      case 'document.call':
        ok = ['getElementById','querySelector','querySelectorAll'].includes(r.method)
          && Array.isArray(r.args) && r.args.length === 1 && boundedString(r.args[0]); break;
      case 'node.get': case 'node.has':
        ok = positiveId(r.id) && allowedRead.has(r.key); break;
      case 'node.call':
        ok = positiveId(r.id) && Array.isArray(r.args) &&
          (r.method === 'getBoundingClientRect' && r.args.length === 0 ||
           r.method === 'getAttribute' && r.args.length === 1 && ['class','id'].includes(r.args[0])); break;
      case 'classList.get': ok = positiveId(r.id) && ['length','value'].includes(r.key); break;
      case 'classList.set': ok = positiveId(r.id) && boundedString(r.value); break;
      case 'classList.call':
        ok = positiveId(r.id) && listMethods.has(r.method) && Array.isArray(r.args)
          && r.args.length <= 32 && r.args.every(scalar); break;
      case 'event.add':
        ok = positiveId(r.listenerId) && listenerTypes.has(r.type)
          && r.target === 'node' && (r.id === 0 || positiveId(r.id))
          && typeof r.capture === 'boolean' && typeof r.once === 'boolean'; break;
      case 'event.remove': ok = positiveId(r.listenerId); break;
      case 'event.control': ok = positiveId(r.eventId) && ['preventDefault','stopPropagation','stopImmediatePropagation'].includes(r.action); break;
      case 'timer.set':
        ok = r.repeat === false && typeof r.delay === 'number' && Number.isFinite(r.delay) && r.delay >= 0 && r.delay <= 10000; break;
      case 'timer.clear': ok = positiveId(r.id); break;
      case 'performance.now': ok = true; break;
      case 'location.get': ok = ['href','origin'].includes(r.key); break;
    }
    // Forward only the parsed/re-serialized object, never an alternate parse of
    // unchecked bytes. The shared dispatcher still validates each operation.
    return ok ? dispatch(JSON.stringify(r)) : blocked;
  } catch {
    return blocked;
  }
}
