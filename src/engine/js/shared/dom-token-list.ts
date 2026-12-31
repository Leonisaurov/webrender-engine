import type { Element } from '../../dom/nodes';

/** The deliberately small transport-neutral operation set already used by Aurora. */
export type DomTokenListMethod = 'add' | 'remove' | 'contains' | 'toggle' | 'item' | 'replace';
export type DomTokenListOperation =
  | { kind: 'get'; key: 'length' | 'value' }
  | { kind: 'set'; key: 'value'; value: string }
  | { kind: 'call'; method: DomTokenListMethod; args: unknown[] };

/** Dispatches existing guest operations to the authoritative DOM ClassList. */
export function dispatchDomTokenList(element: Element, operation: DomTokenListOperation): unknown {
  const list = element.classList;
  if (operation.kind === 'get') return operation.key === 'value' ? list.value : list.length;
  if (operation.kind === 'set') { list.value = operation.value; return true; }
  const args = operation.args;
  switch (operation.method) {
    case 'add': list.add(...args.map(String)); return undefined;
    case 'remove': list.remove(...args.map(String)); return undefined;
    case 'contains': return list.contains(String(args[0]));
    case 'toggle':
      return args.length > 1 && args[1] !== undefined
        ? list.toggle(String(args[0]), Boolean(args[1]))
        : list.toggle(String(args[0]));
    case 'item': return list.item(Number(args[0]));
    case 'replace': return list.replace(String(args[0]), String(args[1]));
  }
}

/** Guest-side facade shared by both QuickJS bootstrap paths. Adapters provide
 * only transport operations; indexed and iterator behavior lives here. */
export const DOM_TOKEN_LIST_GUEST_FACADE_SOURCE = String.raw`
function createAuroraDomTokenList(target, transport, options) {
  let proxy;
  const helpers = options && options.iterableHelpers;
  proxy = new Proxy(target, {
    get(_target, key) {
      if (key === Symbol.toStringTag) return 'DOMTokenList';
      if (key === Symbol.iterator) return function* () { const length = transport.get('length'); for (let i = 0; i < length; i++) yield transport.call('item', [i]); };
      if (helpers && key === 'entries') return function* () { const length = transport.get('length'); for (let i = 0; i < length; i++) yield [i, transport.call('item', [i])]; };
      if (helpers && key === 'keys') return function* () { const length = transport.get('length'); for (let i = 0; i < length; i++) yield i; };
      if (helpers && key === 'values') return function* () { const length = transport.get('length'); for (let i = 0; i < length; i++) yield transport.call('item', [i]); };
      if (key === 'forEach') return (callback, thisArg) => { const length = transport.get('length'); for (let i = 0; i < length; i++) callback.call(thisArg, transport.call('item', [i]), i, proxy); };
      if (key === 'toString' && options && options.toStringFallback) return () => transport.get('value');
      if (typeof key === 'string' && /^(0|[1-9]\d*)$/.test(key)) { const i = Number(key); const value = i < transport.get('length') ? transport.call('item', [i]) : undefined; return value == null ? undefined : value; }
      if (['add', 'remove', 'contains', 'toggle', 'item', 'replace'].includes(key)) return (...args) => transport.call(String(key), args);
      if (key === 'length' || key === 'value') return transport.get(String(key));
      return options && options.reflectTarget ? Reflect.get(target, key, target) : undefined;
    },
    set(_target, key, value) {
      if (key === 'value') { transport.set(String(value)); return true; }
      return options && options.reflectTarget ? Reflect.set(target, key, value, target) : false;
    },
    has(_target, key) {
      if (typeof key === 'string' && /^(0|[1-9]\d*)$/.test(key)) return Number(key) < transport.get('length');
      if (['length', 'value', 'item', 'contains', 'add', 'remove', 'replace', 'toggle', 'forEach'].includes(key)) return true;
      return !!(options && options.reflectTarget && Reflect.has(target, key));
    },
    ownKeys(_target) {
      const indexes = Array.from({ length: transport.get('length') }, (_v, i) => String(i));
      return options && options.reflectTarget ? [...indexes, ...Reflect.ownKeys(target)] : indexes;
    },
    getOwnPropertyDescriptor(_target, key) {
      if (typeof key === 'string' && /^(0|[1-9]\d*)$/.test(key)) { const i = Number(key); return i < transport.get('length') ? { configurable: true, enumerable: true, value: transport.call('item', [i]), writable: false } : undefined; }
      return options && options.reflectTarget ? Reflect.getOwnPropertyDescriptor(target, key) : undefined;
    }
  });
  return proxy;
}`;
