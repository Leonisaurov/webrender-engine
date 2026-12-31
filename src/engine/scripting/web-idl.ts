/**
 * Aurora's verified, Web IDL-inspired contract for language bindings.
 *
 * This describes only APIs present in Aurora's shared core. It is not a copy
 * of a full WHATWG IDL corpus and its Lua extensions are not web standards.
 */
import { CANVAS_METHODS, CANVAS_PROPS } from '../graphics/lua-canvas2d-profile';

export type WebIDLTypeName =
  | 'AudioContext' | 'AudioNode' | 'AudioParam' | 'AudioBuffer' | 'AudioBuffer?' | 'AudioAwaitable' | 'AudioPCMBytes'
  | 'CanvasContext?' | 'WebGLContext' | 'WebGLResource' | 'WebGLArgument' | 'WebGPUResource' | 'CanvasRGBABytes'
  | 'void' | 'any' | 'boolean' | 'byte' | 'unsigned short' | 'unsigned long' | 'long' | 'double' | 'Function'
  | 'DOMString' | 'DOMString?' | 'Node' | 'Node?' | 'NodeOrDOMString' | 'Element' | 'Element?' | 'DocumentFragment'
  | 'Document' | 'Document?' | 'HTMLMediaElement' | 'MediaError?' | 'MediaSource' | 'SourceBuffer' | 'SourceBuffer?' | 'SourceBufferList' | 'MediaTimeRanges' | 'BinaryMediaString' | 'Base64LoopText' | 'Base64LoopResult' | 'TextTrackList' | 'TextTrack?' | 'TextTrackCueList?' | 'TextTrackCue?' | 'HTMLCanvasElement' | 'CanvasRenderingContext2D?' | 'LocalTimeSnapshot' | 'HostRegexText' | 'CanvasStyle' | 'CanvasGradient' | 'CanvasImageData' | 'CanvasPixelData' | 'CanvasMatrix' | 'CanvasPixelSequence' | 'sequence<unsigned long>' | 'DOMRectReadOnly' | 'DOMTokenList' | 'DOMStringMap' | 'CSSStyleDeclaration' | 'Storage' | 'Location' | 'URL' | 'URLSearchParams' | 'FormData' | 'ValidityState' | 'Performance' | 'MediaQueryList'
  | 'MediaQueryListEvent' | 'History' | 'Navigator' | 'PopStateEvent' | 'HashChangeEvent'
  | 'EventTarget' | 'EventTarget?' | 'Event' | 'Event?' | 'EventListener?' | 'EventListenerOptions?'
  | 'MutationObserverOptions?' | 'MutationRecord' | 'sequence<Node>' | 'sequence<Element>' | 'sequence<MutationRecord>'
  | 'sequence<EventTarget>' | 'sequence<DOMRectReadOnly>' | 'sequence<DOMString>' | 'sequence<sequence<DOMString>>';

export interface WebIDLArgument {
  name: string;
  type: WebIDLTypeName;
  optional?: boolean;
  variadic?: boolean;
  defaultValue?: unknown;
}

export interface WebIDLAttribute {
  name: string;
  type: WebIDLTypeName;
  readonly?: boolean;
  getter: string;
  setter?: string;
}

export interface WebIDLOperation {
  name: string;
  arguments: readonly WebIDLArgument[];
  returns: WebIDLTypeName;
  implementation: string;
  /** Lua-only convenience APIs for host facades that cannot expose dynamic fields. */
  luaOnly?: boolean;
}

export interface WebIDLInterface {
  name: string;
  inherits?: string;
  attributes: readonly WebIDLAttribute[];
  operations: readonly WebIDLOperation[];
}

const op = (
  name: string,
  implementation: string,
  returns: WebIDLTypeName,
  ...args: WebIDLArgument[]
): WebIDLOperation => ({ name, implementation, returns, arguments: args });
const arg = (name: string, type: WebIDLTypeName, optional = false, variadic = false): WebIDLArgument =>
  ({ name, type, optional, variadic });
const attr = (
  name: string,
  type: WebIDLTypeName,
  getter: string,
  setter?: string,
): WebIDLAttribute => ({ name, type, getter, setter, readonly: !setter });

export const AURORA_WEB_IDL: readonly WebIDLInterface[] = [
  {
    name: 'EventTarget',
    attributes: [],
    operations: [
      op('addEventListener', 'EventTarget.addEventListener', 'void',
        arg('type', 'DOMString'), arg('callback', 'EventListener?'), arg('options', 'EventListenerOptions?', true)),
      op('removeEventListener', 'EventTarget.removeEventListener', 'void',
        arg('type', 'DOMString'), arg('callback', 'EventListener?'), arg('options', 'EventListenerOptions?', true)),
      op('dispatchEvent', 'EventTarget.dispatchEvent', 'boolean', arg('event', 'Event')),
    ],
  },
  {
    name: 'Node', inherits: 'EventTarget',
    attributes: [
      attr('nodeValue', 'DOMString?', 'Node.nodeValue', 'Node.nodeValue'),
      attr('nodeType', 'unsigned short', 'Node.nodeType'),
      attr('nodeName', 'DOMString', 'Node.nodeName'),
      attr('isConnected', 'boolean', 'Node.isConnected'),
      attr('ownerDocument', 'Document?', 'Node.ownerDocument'),
      attr('textContent', 'DOMString?', 'Node.textContent', 'Node.textContent'),
      attr('parentNode', 'Node?', 'Node.parentNode'),
      attr('parentElement', 'Element?', 'Node.parentElement'),
      attr('firstChild', 'Node?', 'Node.firstChild'),
      attr('lastChild', 'Node?', 'Node.lastChild'),
      attr('previousSibling', 'Node?', 'Node.previousSibling'),
      attr('nextSibling', 'Node?', 'Node.nextSibling'),
      attr('previousElementSibling', 'Element?', 'Node.previousElementSibling'),
      attr('nextElementSibling', 'Element?', 'Node.nextElementSibling'),
      attr('childNodes', 'sequence<Node>', 'Node.childNodes'),
    ],
    operations: [
      op('appendChild', 'Node.appendChild', 'Node', arg('child', 'Node')),
      op('insertBefore', 'Node.insertBefore', 'Node', arg('node', 'Node'), arg('referenceNode', 'Node?', true)),
      op('replaceChild', 'Node.replaceChild', 'Node', arg('newChild', 'Node'), arg('oldChild', 'Node')),
      op('removeChild', 'Node.removeChild', 'Node', arg('child', 'Node')),
      op('hasChildNodes', 'Node.hasChildNodes', 'boolean'),
      op('contains', 'Node.contains', 'boolean', arg('other', 'Node?')),
      op('cloneNode', 'Node.cloneNode', 'Node', arg('deep', 'boolean', true)),
      op('getRootNode', 'Node.getRootNode', 'Node'),
      op('isEqualNode', 'Node.isEqualNode', 'boolean', arg('otherNode', 'Node?')),
      op('normalize', 'Node.normalize', 'void'),
    ],
  },
  {
    name: 'Document', inherits: 'Node',
    attributes: [
      attr('children', 'sequence<Element>', 'Document.children'),
      attr('documentElement', 'Element?', 'Document.documentElement'),
      attr('doctype', 'Node?', 'Document.doctype'),
      attr('compatMode', 'DOMString', 'Document.compatMode'),
      attr('forms', 'sequence<Element>', 'Document.forms'),
      attr('images', 'sequence<Element>', 'Document.images'),
      attr('scripts', 'sequence<Element>', 'Document.scripts'),
      attr('head', 'Element?', 'Document.head'),
      attr('body', 'Element?', 'Document.body'),
      attr('activeElement', 'Element?', 'Document.activeElement'),
      attr('readyState', 'DOMString', 'Document.readyState'),
      attr('title', 'DOMString', 'Document.title', 'Document.title'),
    ],
    operations: [
      op('getElementById', 'Document.getElementById', 'Element?', arg('id', 'DOMString')),
      op('getElementsByTagName', 'Document.getElementsByTagName', 'sequence<Element>', arg('qualifiedName', 'DOMString')),
      op('getElementsByName', 'Document.getElementsByName', 'sequence<Element>', arg('elementName', 'DOMString')),
      op('getElementsByClassName', 'Document.getElementsByClassName', 'sequence<Element>', arg('classNames', 'DOMString')),
      op('querySelector', 'Document.querySelector', 'Element?', arg('selector', 'DOMString')),
      op('querySelectorAll', 'Document.querySelectorAll', 'sequence<Element>', arg('selector', 'DOMString')),
      op('elementFromPoint', 'Document.elementFromPoint', 'Element?', arg('x', 'double'), arg('y', 'double')),
      op('elementsFromPoint', 'Document.elementsFromPoint', 'sequence<Element>', arg('x', 'double'), arg('y', 'double')),
      op('createElement', 'Document.createElement', 'Element', arg('tagName', 'DOMString')),
      op('createElementNS', 'Document.createElementNS', 'Element', arg('namespace', 'DOMString?'), arg('qualifiedName', 'DOMString')),
      op('createTextNode', 'Document.createTextNode', 'Node', arg('data', 'DOMString')),
      op('createComment', 'Document.createComment', 'Node', arg('data', 'DOMString')),
      op('createDocumentFragment', 'Document.createDocumentFragment', 'DocumentFragment'),
    ],
  },
  {
    name: 'DocumentFragment', inherits: 'Node',
    attributes: [
      attr('children', 'sequence<Element>', 'DocumentFragment.children'),
      attr('firstElementChild', 'Element?', 'DocumentFragment.firstElementChild'),
      attr('lastElementChild', 'Element?', 'DocumentFragment.lastElementChild'),
    ],
    operations: [],
  },
  {
    name: 'DOMRectReadOnly',
    attributes: [
      attr('x', 'double', 'DOMRectReadOnly.x'),
      attr('y', 'double', 'DOMRectReadOnly.y'),
      attr('width', 'double', 'DOMRectReadOnly.width'),
      attr('height', 'double', 'DOMRectReadOnly.height'),
      attr('top', 'double', 'DOMRectReadOnly.top'),
      attr('right', 'double', 'DOMRectReadOnly.right'),
      attr('bottom', 'double', 'DOMRectReadOnly.bottom'),
      attr('left', 'double', 'DOMRectReadOnly.left'),
    ],
    operations: [op('toJSON', 'DOMRectReadOnly.toJSON', 'any')],
  },
  {
    name: 'Element', inherits: 'Node',
    attributes: [
      attr('children', 'sequence<Element>', 'Element.children'),
      attr('firstElementChild', 'Element?', 'Element.firstElementChild'),
      attr('lastElementChild', 'Element?', 'Element.lastElementChild'),
      attr('localName', 'DOMString', 'Element.localName'),
      attr('tagName', 'DOMString', 'Element.tagName'),
      attr('namespaceURI', 'DOMString?', 'Element.namespaceURI'),
      attr('id', 'DOMString', 'Element.id', 'Element.id'),
      attr('type', 'DOMString', 'Element.type', 'Element.type'),
      attr('name', 'DOMString', 'Element.name', 'Element.name'),
      attr('placeholder', 'DOMString', 'Element.placeholder', 'Element.placeholder'),
      attr('defaultValue', 'DOMString', 'Element.defaultValue', 'Element.defaultValue'),
      attr('defaultChecked', 'boolean', 'Element.defaultChecked', 'Element.defaultChecked'),
      attr('className', 'DOMString', 'Element.className', 'Element.className'),
      attr('innerHTML', 'DOMString', 'Element.innerHTML', 'Element.innerHTML'),
      attr('innerText', 'DOMString', 'Element.innerText', 'Element.innerText'),
      attr('outerHTML', 'DOMString', 'Element.outerHTML'),
      attr('classList', 'DOMTokenList', 'Element.classList'),
      attr('dataset', 'DOMStringMap', 'Element.dataset'),
      attr('style', 'CSSStyleDeclaration', 'Element.style'),
      attr('value', 'DOMString', 'Element.value', 'Element.value'),
      attr('checked', 'boolean', 'Element.checked', 'Element.checked'),
      attr('disabled', 'boolean', 'Element.disabled', 'Element.disabled'),
      attr('readOnly', 'boolean', 'Element.readOnly', 'Element.readOnly'),
      attr('hidden', 'boolean', 'Element.hidden', 'Element.hidden'),
      attr('maxLength', 'long', 'Element.maxLength'),
      attr('minLength', 'long', 'Element.minLength'),
      attr('willValidate', 'boolean', 'Element.willValidate'),
      attr('scrollTop', 'double', 'Element.scrollTop', 'Element.scrollTop'),
      attr('scrollLeft', 'double', 'Element.scrollLeft', 'Element.scrollLeft'),
      attr('scrollHeight', 'double', 'Element.scrollHeight'),
      attr('scrollWidth', 'double', 'Element.scrollWidth'),
      attr('clientHeight', 'double', 'Element.clientHeight'),
      attr('clientWidth', 'double', 'Element.clientWidth'),
      attr('offsetWidth', 'double', 'Element.offsetWidth'),
      attr('offsetHeight', 'double', 'Element.offsetHeight'),
      attr('offsetParent', 'Element?', 'Element.offsetParent'),
      attr('validity', 'ValidityState', 'Element.validity'),
      attr('validationMessage', 'DOMString', 'Element.validationMessage'),
      attr('required', 'boolean', 'Element.required', 'Element.required'),
      attr('async', 'boolean', 'Element.async', 'Element.async'),
      attr('open', 'boolean', 'Element.open', 'Element.open'),
      attr('returnValue', 'DOMString', 'Element.returnValue', 'Element.returnValue'),
      attr('form', 'Element?', 'Element.form'),
      attr('elements', 'sequence<Element>', 'Element.elements'),
    ],
    operations: [
      op('getAttribute', 'Element.getAttribute', 'DOMString?', arg('name', 'DOMString')),
      op('getAttributeNS', 'Element.getAttributeNS', 'DOMString?',
        arg('namespace', 'DOMString?'), arg('localName', 'DOMString')),
      op('getAttributeNames', 'Element.getAttributeNames', 'sequence<DOMString>'),
      op('setAttribute', 'Element.setAttribute', 'void', arg('name', 'DOMString'), arg('value', 'DOMString')),
      op('setAttributeNS', 'Element.setAttributeNS', 'void',
        arg('namespace', 'DOMString?'), arg('qualifiedName', 'DOMString'), arg('value', 'DOMString')),
      op('hasAttribute', 'Element.hasAttribute', 'boolean', arg('name', 'DOMString')),
      op('hasAttributeNS', 'Element.hasAttributeNS', 'boolean',
        arg('namespace', 'DOMString?'), arg('localName', 'DOMString')),
      op('removeAttribute', 'Element.removeAttribute', 'void', arg('name', 'DOMString')),
      op('removeAttributeNS', 'Element.removeAttributeNS', 'void',
        arg('namespace', 'DOMString?'), arg('localName', 'DOMString')),
      op('toggleAttribute', 'Element.toggleAttribute', 'boolean', arg('name', 'DOMString'), arg('force', 'boolean', true)),
      op('matches', 'Element.matches', 'boolean', arg('selectors', 'DOMString')),
      op('closest', 'Element.closest', 'Element?', arg('selectors', 'DOMString')),
      op('querySelector', 'Element.querySelector', 'Element?', arg('selectors', 'DOMString')),
      op('querySelectorAll', 'Element.querySelectorAll', 'sequence<Element>', arg('selectors', 'DOMString')),
      op('getBoundingClientRect', 'Element.getBoundingClientRect', 'DOMRectReadOnly'),
      op('getClientRects', 'Element.getClientRects', 'sequence<DOMRectReadOnly>'),
      op('append', 'Element.append', 'void', arg('nodes', 'NodeOrDOMString', false, true)),
      op('prepend', 'Element.prepend', 'void', arg('nodes', 'NodeOrDOMString', false, true)),
      op('replaceChildren', 'Element.replaceChildren', 'void', arg('nodes', 'NodeOrDOMString', false, true)),
      op('before', 'Element.before', 'void', arg('nodes', 'NodeOrDOMString', false, true)),
      op('after', 'Element.after', 'void', arg('nodes', 'NodeOrDOMString', false, true)),
      op('replaceWith', 'Element.replaceWith', 'void', arg('nodes', 'NodeOrDOMString', false, true)),
      op('remove', 'Element.remove', 'void'),
      op('show', 'Element.show', 'void'),
      op('showModal', 'Element.showModal', 'void'),
      op('close', 'Element.close', 'void', arg('returnValue', 'DOMString', true)),
      op('focus', 'Element.focus', 'void'),
      op('blur', 'Element.blur', 'void'),
      op('scroll', 'Element.scroll', 'void', arg('x', 'double', true), arg('y', 'double', true)),
      op('scrollTo', 'Element.scrollTo', 'void', arg('x', 'double', true), arg('y', 'double', true)),
      op('scrollBy', 'Element.scrollBy', 'void', arg('x', 'double', true), arg('y', 'double', true)),
      op('scrollIntoView', 'Element.scrollIntoView', 'void', arg('alignToTop', 'boolean', true)),
      op('click', 'Element.click', 'void'),
      op('checkValidity', 'Element.checkValidity', 'boolean'),
      op('reportValidity', 'Element.reportValidity', 'boolean'),
      op('setCustomValidity', 'Element.setCustomValidity', 'void', arg('message', 'DOMString')),
      op('insertAdjacentElement', 'Element.insertAdjacentElement', 'Element?',
        arg('position', 'DOMString'), arg('element', 'Element')),
      op('insertAdjacentHTML', 'Element.insertAdjacentHTML', 'void',
        arg('position', 'DOMString'), arg('html', 'DOMString')),
      op('reset', 'Element.reset', 'void'),
    ],
  },
  {
    name: 'DOMStringMap',
    attributes: [],
    operations: [
      { ...op('get', 'DOMStringMap.get', 'DOMString?', arg('key', 'DOMString')), luaOnly: true },
      { ...op('set', 'DOMStringMap.set', 'void', arg('key', 'DOMString'), arg('value', 'DOMString')), luaOnly: true },
      { ...op('has', 'DOMStringMap.has', 'boolean', arg('key', 'DOMString')), luaOnly: true },
      { ...op('delete', 'DOMStringMap.delete', 'boolean', arg('key', 'DOMString')), luaOnly: true },
      { ...op('keys', 'DOMStringMap.keys', 'sequence<DOMString>'), luaOnly: true },
    ],
  },
  {
    name: 'DOMTokenList',
    attributes: [attr('value', 'DOMString', 'DOMTokenList.value', 'DOMTokenList.value'),
      attr('length', 'unsigned short', 'DOMTokenList.length')],
    operations: [
      op('item', 'DOMTokenList.item', 'DOMString?', arg('index', 'unsigned short')),
      op('contains', 'DOMTokenList.contains', 'boolean', arg('token', 'DOMString')),
      op('add', 'DOMTokenList.add', 'void', arg('tokens', 'DOMString', false, true)),
      op('remove', 'DOMTokenList.remove', 'void', arg('tokens', 'DOMString', false, true)),
      op('toggle', 'DOMTokenList.toggle', 'boolean', arg('token', 'DOMString'), arg('force', 'boolean', true)),
      op('replace', 'DOMTokenList.replace', 'boolean', arg('oldToken', 'DOMString'), arg('newToken', 'DOMString')),
    ],
  },
  {
    name: 'CSSStyleDeclaration',
    attributes: [attr('cssText', 'DOMString', 'CSSStyleDeclaration.cssText', 'CSSStyleDeclaration.cssText'),
      attr('length', 'unsigned short', 'CSSStyleDeclaration.length')],
    operations: [
      op('item', 'CSSStyleDeclaration.item', 'DOMString', arg('index', 'unsigned long')),
      op('getPropertyValue', 'CSSStyleDeclaration.getPropertyValue', 'DOMString', arg('property', 'DOMString')),
      op('getPropertyPriority', 'CSSStyleDeclaration.getPropertyPriority', 'DOMString', arg('property', 'DOMString')),
      op('setProperty', 'CSSStyleDeclaration.setProperty', 'void', arg('property', 'DOMString'),
        arg('value', 'DOMString?'), arg('priority', 'DOMString', true)),
      op('removeProperty', 'CSSStyleDeclaration.removeProperty', 'DOMString', arg('property', 'DOMString')),
    ],
  },
  {
    name: 'Storage', attributes: [attr('length', 'unsigned long', 'Storage.length')],
    operations: [
      op('key', 'Storage.key', 'DOMString?', arg('index', 'unsigned long')),
      op('getItem', 'Storage.getItem', 'DOMString?', arg('key', 'DOMString')),
      op('setItem', 'Storage.setItem', 'void', arg('key', 'DOMString'), arg('value', 'DOMString')),
      op('removeItem', 'Storage.removeItem', 'void', arg('key', 'DOMString')),
      op('clear', 'Storage.clear', 'void'),
    ],
  },
  {
    name: 'Location', attributes: [
      attr('href', 'DOMString', 'Location.href', 'Location.href'),
      attr('origin', 'DOMString', 'Location.origin'),
      attr('protocol', 'DOMString', 'Location.protocol', 'Location.protocol'),
      attr('host', 'DOMString', 'Location.host', 'Location.host'),
      attr('hostname', 'DOMString', 'Location.hostname', 'Location.hostname'),
      attr('port', 'DOMString', 'Location.port', 'Location.port'),
      attr('pathname', 'DOMString', 'Location.pathname', 'Location.pathname'),
      attr('search', 'DOMString', 'Location.search', 'Location.search'),
      attr('hash', 'DOMString', 'Location.hash', 'Location.hash'),
    ], operations: [
      op('assign', 'Location.assign', 'void', arg('url', 'DOMString')),
      op('replace', 'Location.replace', 'void', arg('url', 'DOMString')),
      op('reload', 'Location.reload', 'void'),
    ],
  },
  {
    name: 'History', attributes: [
      attr('length', 'unsigned long', 'History.length'),
      attr('state', 'any', 'History.state'),
    ], operations: [
      op('back', 'History.back', 'void'),
      op('forward', 'History.forward', 'void'),
      op('go', 'History.go', 'void', arg('delta', 'long', true)),
      op('pushState', 'History.pushState', 'void', arg('state', 'any', false),
        arg('title', 'DOMString'), arg('url', 'DOMString', true)),
      op('replaceState', 'History.replaceState', 'void', arg('state', 'any', false),
        arg('title', 'DOMString'), arg('url', 'DOMString', true)),
    ],
  },
  {
    name: 'Navigator', attributes: [
      attr('userAgent', 'DOMString', 'Navigator.userAgent'),
      attr('language', 'DOMString', 'Navigator.language'),
      attr('languages', 'sequence<DOMString>', 'Navigator.languages'),
      attr('platform', 'DOMString', 'Navigator.platform'),
    ], operations: [
      op('sendBeacon', 'Navigator.sendBeacon', 'any', arg('url', 'DOMString'), arg('data', 'DOMString?', true)),
    ],
  },
  {
    name: 'PopStateEvent', inherits: 'Event', attributes: [
      attr('state', 'any', 'PopStateEvent.state'),
    ], operations: [],
  },
  {
    name: 'HashChangeEvent', inherits: 'Event', attributes: [
      attr('oldURL', 'DOMString', 'HashChangeEvent.oldURL'),
      attr('newURL', 'DOMString', 'HashChangeEvent.newURL'),
    ], operations: [],
  },
  {
    name: 'URL', attributes: [
      attr('href', 'DOMString', 'URL.href', 'URL.href'),
      attr('origin', 'DOMString', 'URL.origin'),
      attr('searchParams', 'URLSearchParams', 'URL.searchParams'),
      attr('protocol', 'DOMString', 'URL.protocol', 'URL.protocol'),
      attr('username', 'DOMString', 'URL.username', 'URL.username'),
      attr('password', 'DOMString', 'URL.password', 'URL.password'),
      attr('host', 'DOMString', 'URL.host', 'URL.host'),
      attr('hostname', 'DOMString', 'URL.hostname', 'URL.hostname'),
      attr('port', 'DOMString', 'URL.port', 'URL.port'),
      attr('pathname', 'DOMString', 'URL.pathname', 'URL.pathname'),
      attr('search', 'DOMString', 'URL.search', 'URL.search'),
      attr('hash', 'DOMString', 'URL.hash', 'URL.hash'),
    ], operations: [
      op('toString', 'URL.toString', 'DOMString'),
      op('toJSON', 'URL.toJSON', 'DOMString'),
    ],
  },
  {
    name: 'URLSearchParams', attributes: [], operations: [
      op('append', 'URLSearchParams.append', 'void', arg('name', 'DOMString'), arg('value', 'DOMString')),
      op('delete', 'URLSearchParams.delete', 'void', arg('name', 'DOMString')),
      op('get', 'URLSearchParams.get', 'DOMString?', arg('name', 'DOMString')),
      op('getAll', 'URLSearchParams.getAll', 'sequence<DOMString>', arg('name', 'DOMString')),
      op('has', 'URLSearchParams.has', 'boolean', arg('name', 'DOMString')),
      op('keys', 'URLSearchParams.keys', 'sequence<DOMString>'),
      op('values', 'URLSearchParams.values', 'sequence<DOMString>'),
      op('entries', 'URLSearchParams.entries', 'sequence<sequence<DOMString>>'),
      op('set', 'URLSearchParams.set', 'void', arg('name', 'DOMString'), arg('value', 'DOMString')),
      op('sort', 'URLSearchParams.sort', 'void'),
      op('toString', 'URLSearchParams.toString', 'DOMString'),
    ],
  },
  {
    name: 'FormData', attributes: [], operations: [
      op('append', 'FormData.append', 'void', arg('name', 'DOMString'), arg('value', 'DOMString')),
      op('delete', 'FormData.delete', 'void', arg('name', 'DOMString')),
      op('get', 'FormData.get', 'DOMString?', arg('name', 'DOMString')),
      op('getAll', 'FormData.getAll', 'sequence<DOMString>', arg('name', 'DOMString')),
      op('has', 'FormData.has', 'boolean', arg('name', 'DOMString')),
      op('keys', 'FormData.keys', 'sequence<DOMString>'),
      op('values', 'FormData.values', 'sequence<DOMString>'),
      op('entries', 'FormData.entries', 'sequence<sequence<DOMString>>'),
      op('set', 'FormData.set', 'void', arg('name', 'DOMString'), arg('value', 'DOMString')),
    ],
  },
  {
    name: 'ValidityState', attributes: [
      attr('valueMissing', 'boolean', 'ValidityState.valueMissing'),
      attr('typeMismatch', 'boolean', 'ValidityState.typeMismatch'),
      attr('patternMismatch', 'boolean', 'ValidityState.patternMismatch'),
      attr('tooLong', 'boolean', 'ValidityState.tooLong'),
      attr('tooShort', 'boolean', 'ValidityState.tooShort'),
      attr('stepMismatch', 'boolean', 'ValidityState.stepMismatch'),
      attr('rangeUnderflow', 'boolean', 'ValidityState.rangeUnderflow'),
      attr('rangeOverflow', 'boolean', 'ValidityState.rangeOverflow'),
      attr('badInput', 'boolean', 'ValidityState.badInput'),
      attr('customError', 'boolean', 'ValidityState.customError'),
      attr('valid', 'boolean', 'ValidityState.valid'),
    ], operations: [],
  },
  {
    name: 'Performance', attributes: [], operations: [
      op('now', 'Performance.now', 'double'),
    ],
  },
  {
    name: 'Event',
    attributes: [
      attr('type', 'DOMString', 'Event.type'), attr('target', 'EventTarget?', 'Event.target'),
      attr('srcElement', 'EventTarget?', 'Event.srcElement'),
      attr('currentTarget', 'EventTarget?', 'Event.currentTarget'), attr('eventPhase', 'unsigned short', 'Event.eventPhase'),
      attr('bubbles', 'boolean', 'Event.bubbles'), attr('cancelable', 'boolean', 'Event.cancelable'),
      attr('defaultPrevented', 'boolean', 'Event.defaultPrevented'), attr('key', 'DOMString', 'Event.key'),
      attr('code', 'DOMString', 'Event.code'),
      attr('repeat', 'boolean', 'Event.repeat'), attr('altKey', 'boolean', 'Event.altKey'),
      attr('ctrlKey', 'boolean', 'Event.ctrlKey'), attr('shiftKey', 'boolean', 'Event.shiftKey'),
      attr('metaKey', 'boolean', 'Event.metaKey'),
      attr('clientX', 'double', 'Event.clientX'), attr('clientY', 'double', 'Event.clientY'),
      attr('pageX', 'double', 'Event.pageX'), attr('pageY', 'double', 'Event.pageY'),
      attr('button', 'long', 'Event.button'), attr('buttons', 'unsigned short', 'Event.buttons'),
      attr('deltaX', 'double', 'Event.deltaX'), attr('deltaY', 'double', 'Event.deltaY'),
      attr('deltaMode', 'unsigned long', 'Event.deltaMode'),
      attr('data', 'DOMString?', 'Event.data'), attr('inputType', 'DOMString', 'Event.inputType'),
      attr('detail', 'any', 'Event.detail'), attr('relatedTarget', 'EventTarget?', 'Event.relatedTarget'),
    ],
    operations: [
      op('composedPath', 'Event.composedPath', 'sequence<EventTarget>'),
      op('preventDefault', 'Event.preventDefault', 'void'),
      op('stopPropagation', 'Event.stopPropagation', 'void'),
      op('stopImmediatePropagation', 'Event.stopImmediatePropagation', 'void'),
    ],
  },
  {
    name: 'MutationObserver', attributes: [], operations: [
      op('observe', 'MutationObserver.observe', 'void', arg('target', 'Node'), arg('options', 'MutationObserverOptions?', true)),
      op('disconnect', 'MutationObserver.disconnect', 'void'),
      op('takeRecords', 'MutationObserver.takeRecords', 'sequence<MutationRecord>'),
    ],
  },
  {
    name: 'MutationRecord', attributes: [
      attr('type', 'DOMString', 'MutationRecord.type'),
      attr('target', 'Node', 'MutationRecord.target'),
      attr('addedNodes', 'sequence<Node>', 'MutationRecord.addedNodes'),
      attr('removedNodes', 'sequence<Node>', 'MutationRecord.removedNodes'),
      attr('previousSibling', 'Node?', 'MutationRecord.previousSibling'),
      attr('nextSibling', 'Node?', 'MutationRecord.nextSibling'),
      attr('attributeName', 'DOMString?', 'MutationRecord.attributeName'),
      attr('attributeNamespace', 'DOMString?', 'MutationRecord.attributeNamespace'),
      attr('oldValue', 'DOMString?', 'MutationRecord.oldValue'),
    ], operations: [],
  },
  {
    name: 'Window', inherits: 'EventTarget',
    attributes: [
      attr('document', 'Document', 'Window.document'),
      attr('innerWidth', 'long', 'Window.innerWidth'),
      attr('innerHeight', 'long', 'Window.innerHeight'),
      attr('outerWidth', 'long', 'Window.outerWidth'),
      attr('outerHeight', 'long', 'Window.outerHeight'),
      attr('devicePixelRatio', 'double', 'Window.devicePixelRatio'),
      attr('scrollX', 'double', 'Window.scrollX'),
      attr('scrollY', 'double', 'Window.scrollY'),
      attr('pageXOffset', 'double', 'Window.pageXOffset'),
      attr('pageYOffset', 'double', 'Window.pageYOffset'),
      attr('localStorage', 'Storage', 'Window.localStorage'),
      attr('sessionStorage', 'Storage', 'Window.sessionStorage'),
      attr('location', 'Location', 'Window.location'),
      attr('history', 'History', 'Window.history'),
      attr('navigator', 'Navigator', 'Window.navigator'),
      attr('performance', 'Performance', 'Window.performance'),
    ],
    operations: [
      op('setTimeout', 'Window.setTimeout', 'long', arg('callback', 'Function'), arg('delay', 'long', true, false)),
      op('setInterval', 'Window.setInterval', 'long', arg('callback', 'Function'), arg('delay', 'long', true, false)),
      op('queueMicrotask', 'Window.queueMicrotask', 'void', arg('callback', 'Function')),
      op('clearTimeout', 'Window.clearTimeout', 'void', arg('id', 'long')),
      op('clearInterval', 'Window.clearInterval', 'void', arg('id', 'long')),
      op('requestAnimationFrame', 'Window.requestAnimationFrame', 'long', arg('callback', 'Function')),
      op('cancelAnimationFrame', 'Window.cancelAnimationFrame', 'void', arg('id', 'long')),
      op('scrollTo', 'Window.scrollTo', 'void', arg('x', 'double', true), arg('y', 'double', true)),
      op('scrollBy', 'Window.scrollBy', 'void', arg('x', 'double', true), arg('y', 'double', true)),
      op('matchMedia', 'Window.matchMedia', 'MediaQueryList', arg('query', 'DOMString')),
      op('localTime','Window.localTime','LocalTimeSnapshot'),
      op('regexTest','Window.regexTest','boolean',arg('profile','HostRegexText'),arg('input','HostRegexText')),
      op('regexReplace','Window.regexReplace','DOMString',arg('profile','HostRegexText'),arg('input','HostRegexText'),arg('replacement','HostRegexText')),
      op('createCanvasImageDataBytes','Window.createCanvasImageDataBytes','CanvasImageData',arg('width','unsigned long'),arg('height','unsigned long'),arg('bytes','CanvasRGBABytes')),
      op('getWebGPU','Window.getWebGPU','WebGPUResource'),
      op('isWebAudioAvailable','Window.isWebAudioAvailable','boolean'),
      op('analyzeAudioFloat32','Window.analyzeAudioFloat32','double',arg('bytes','AudioPCMBytes'),arg('start','unsigned long'),arg('end','unsigned long'),arg('mode','DOMString')),
      op('compareAudioFloat32','Window.compareAudioFloat32','double',arg('copy','AudioPCMBytes'),arg('source','AudioPCMBytes'),arg('start','unsigned long')),
      op('createOfflineAudioContext','Window.createOfflineAudioContext','AudioContext',arg('channels','unsigned long'),arg('length','unsigned long'),arg('sampleRate','double')),
      op('createAudioContext','Window.createAudioContext','AudioContext',arg('sampleRate','double',true)),
      op('createAudioBuffer','Window.createAudioBuffer','AudioBuffer',arg('channels','unsigned long'),arg('length','unsigned long'),arg('sampleRate','double')),
      op('createMediaSource','Window.createMediaSource','MediaSource'),
      op('isMediaSourceTypeSupported','Window.isMediaSourceTypeSupported','boolean',arg('type','DOMString')),
      op('revokeMediaSourceURL','Window.revokeMediaSourceURL','void',arg('url','DOMString')),
      op('decodeBase64Loop','Window.decodeBase64Loop','Base64LoopResult',arg('profile','DOMString'),arg('input','Base64LoopText')),
    ],
  },
  {
    name:'AudioContext',attributes:[
      attr('currentTime','double','AudioContext.currentTime'),attr('sampleRate','double','AudioContext.sampleRate'),
      attr('state','DOMString','AudioContext.state'),attr('contextType','DOMString','AudioContext.contextType'),attr('destination','AudioNode','AudioContext.destination'),
    ],operations:[
      op('createAnalyser','AudioContext.createAnalyser','AudioNode'),op('createGain','AudioContext.createGain','AudioNode'),op('createOscillator','AudioContext.createOscillator','AudioNode'),op('createBufferSource','AudioContext.createBufferSource','AudioNode'),
      op('createBuffer','AudioContext.createBuffer','AudioBuffer',arg('channels','unsigned long'),arg('length','unsigned long'),arg('sampleRate','double')),
      op('startRendering','AudioContext.startRendering','AudioAwaitable'),op('decodeAudioData','AudioContext.decodeAudioData','AudioAwaitable',arg('bytes','AudioPCMBytes')),
      ...['resume','suspend','close'].map(name=>op(name,'AudioContext.'+name,'AudioAwaitable')),
      ...['addEventListener','removeEventListener'].map(name=>op(name,'AudioContext.'+name,'void',arg('type','DOMString'),arg('callback','EventListener?'),arg('options','EventListenerOptions?',true))),
    ],
  },
  {
    name:'AudioNode',attributes:[
      attr('context','AudioContext','AudioNode.context'),attr('nodeType','DOMString','AudioNode.nodeType'),
      attr('type','DOMString','AudioNode.type','AudioNode.type'),attr('gain','AudioParam','AudioNode.gain'),attr('frequency','AudioParam','AudioNode.frequency'),attr('detune','AudioParam','AudioNode.detune'),attr('playbackRate','AudioParam','AudioNode.playbackRate'),
      attr('buffer','AudioBuffer?','AudioNode.buffer','AudioNode.buffer'),
      attr('fftSize','unsigned long','AudioNode.fftSize','AudioNode.fftSize'),attr('smoothingTimeConstant','double','AudioNode.smoothingTimeConstant','AudioNode.smoothingTimeConstant'),attr('frequencyBinCount','unsigned long','AudioNode.frequencyBinCount'),
    ],operations:[
      op('connect','AudioNode.connect','AudioNode',arg('destination','AudioNode'),arg('output','unsigned long',true),arg('input','unsigned long',true)),
      op('disconnect','AudioNode.disconnect','void'),op('start','AudioNode.start','void',arg('when','double',true),arg('offset','double',true),arg('duration','double',true)),
      op('stop','AudioNode.stop','void',arg('when','double',true)),
      op('getByteFrequencyBytes','AudioNode.getByteFrequencyBytes','AudioPCMBytes',arg('length','unsigned long')),
      op('getFloatTimeDomainBytes','AudioNode.getFloatTimeDomainBytes','AudioPCMBytes',arg('length','unsigned long')),
      ...['addEventListener','removeEventListener'].map(name=>op(name,'AudioNode.'+name,'void',arg('type','DOMString'),arg('callback','EventListener?'),arg('options','EventListenerOptions?',true))),
    ],
  },
  {
    name:'OfflineAudioCompletionEvent',inherits:'Event',attributes:[attr('renderedBuffer','AudioBuffer','OfflineAudioCompletionEvent.renderedBuffer')],operations:[],
  },{
    name:'AudioParam',attributes:[attr('value','double','AudioParam.value','AudioParam.value'),attr('defaultValue','double','AudioParam.defaultValue')],operations:[
      ...['setValueAtTime','linearRampToValueAtTime','exponentialRampToValueAtTime'].map(name=>op(name,'AudioParam.'+name,'AudioParam',arg('value','double'),arg('time','double'))),
    ],
  },
  {
    name:'AudioBuffer',attributes:[attr('length','unsigned long','AudioBuffer.length'),attr('sampleRate','double','AudioBuffer.sampleRate'),attr('numberOfChannels','unsigned long','AudioBuffer.numberOfChannels'),attr('duration','double','AudioBuffer.duration')],operations:[
      // Explicit little-endian Float32 PCM byte strings (Lua convenience API).
      op('getChannelBytes','AudioBuffer.getChannelBytes','AudioPCMBytes',arg('channel','unsigned long')),
      op('copyToChannelBytes','AudioBuffer.copyToChannelBytes','void',arg('bytes','AudioPCMBytes'),arg('channel','unsigned long'),arg('start','unsigned long',true)),
    ],
  },
  {
    name:'LocalTimeSnapshot',attributes:[attr('hours','unsigned short','LocalTimeSnapshot.hours'),attr('minutes','unsigned short','LocalTimeSnapshot.minutes'),attr('seconds','unsigned short','LocalTimeSnapshot.seconds')],operations:[],
  },
  {
    name: 'MediaQueryList', inherits: 'EventTarget',
    attributes: [
      attr('media', 'DOMString', 'MediaQueryList.media'),
      attr('matches', 'boolean', 'MediaQueryList.matches'),
      attr('onchange', 'EventListener?', 'MediaQueryList.onchange', 'MediaQueryList.onchange'),
    ],
    operations: [
      op('addListener', 'MediaQueryList.addListener', 'void', arg('callback', 'EventListener?')),
      op('removeListener', 'MediaQueryList.removeListener', 'void', arg('callback', 'EventListener?')),
    ],
  },
  {
    name: 'MediaQueryListEvent', inherits: 'Event',
    attributes: [
      attr('media', 'DOMString', 'MediaQueryListEvent.media'),
      attr('matches', 'boolean', 'MediaQueryListEvent.matches'),
    ],
    operations: [],
  },
  {
    name: 'Console', attributes: [], operations: [
      op('log', 'Console.log', 'void', arg('values', 'any', false, true)),
      op('info', 'Console.info', 'void', arg('values', 'any', false, true)),
      op('warn', 'Console.warn', 'void', arg('values', 'any', false, true)),
      op('error', 'Console.error', 'void', arg('values', 'any', false, true)),
    ],
  },
  {name:'Base64LoopResult',attributes:[attr('bytes','BinaryMediaString','Base64LoopResult.bytes'),attr('length','unsigned long','Base64LoopResult.length'),attr('capacity','unsigned long','Base64LoopResult.capacity')],operations:[]},
  {
    name:'MediaSource',attributes:[attr('readyState','DOMString','MediaSource.readyState'),attr('duration','double','MediaSource.duration'),attr('sourceBuffers','SourceBufferList','MediaSource.sourceBuffers'),attr('activeSourceBuffers','SourceBufferList','MediaSource.activeSourceBuffers')],operations:[
      op('createObjectURL','MediaSource.createObjectURL','DOMString'),op('addSourceBuffer','MediaSource.addSourceBuffer','SourceBuffer',arg('codec','DOMString')),
      op('removeSourceBuffer','MediaSource.removeSourceBuffer','void',arg('buffer','SourceBuffer')),
      op('endOfStream','MediaSource.endOfStream','void',arg('error','DOMString?',true)),
      op('addEventListener','MediaSource.addEventListener','void',arg('type','DOMString'),arg('callback','EventListener?'),arg('options','EventListenerOptions?',true)),
      op('removeEventListener','MediaSource.removeEventListener','void',arg('type','DOMString'),arg('callback','EventListener?'),arg('options','EventListenerOptions?',true)),
    ],
  },
  {
    name:'SourceBuffer',attributes:[attr('updating','boolean','SourceBuffer.updating'),attr('buffered','MediaTimeRanges','SourceBuffer.buffered')],operations:[
      op('appendBufferBytes','SourceBuffer.appendBufferBytes','void',arg('bytes','BinaryMediaString')),
      op('remove','SourceBuffer.remove','void',arg('start','double'),arg('end','double')),op('abort','SourceBuffer.abort','void'),
      op('addEventListener','SourceBuffer.addEventListener','void',arg('type','DOMString'),arg('callback','EventListener?'),arg('options','EventListenerOptions?',true)),
      op('removeEventListener','SourceBuffer.removeEventListener','void',arg('type','DOMString'),arg('callback','EventListener?'),arg('options','EventListenerOptions?',true)),
    ],
  },
  {
    name:'SourceBufferList',attributes:[attr('length','unsigned long','SourceBufferList.length')],operations:[op('item','SourceBufferList.item','SourceBuffer?',arg('index','unsigned long'))],
  },
  {
    name:'MediaTimeRanges',attributes:[attr('length','unsigned long','MediaTimeRanges.length')],operations:[op('start','MediaTimeRanges.start','double',arg('index','unsigned long')),op('end','MediaTimeRanges.end','double',arg('index','unsigned long'))],
  },
  {
    name:'HTMLMediaElement',inherits:'Element',attributes:[attr('textTracks','TextTrackList','HTMLMediaElement.textTracks'),attr('error','MediaError?','HTMLMediaElement.error')],operations:[],
  },
  {
    name:'MediaError',attributes:[attr('code','unsigned long','MediaError.code'),attr('message','DOMString','MediaError.message')],operations:[],
  },
  {
    name:'TextTrackList',attributes:[attr('length','unsigned long','TextTrackList.length')],operations:[op('item','TextTrackList.item','TextTrack?',arg('index','unsigned long'))],
  },
  {
    name:'TextTrack',attributes:[
      ...['id','kind','label','language'].map(name=>attr(name,'DOMString','TextTrack.'+name)),
      attr('mode','DOMString','TextTrack.mode','TextTrack.mode'),
      attr('cues','TextTrackCueList?','TextTrack.cues'),attr('activeCues','TextTrackCueList?','TextTrack.activeCues'),
    ],operations:[
      op('addEventListener','TextTrack.addEventListener','void',arg('type','DOMString'),arg('callback','EventListener?'),arg('options','EventListenerOptions?',true)),
      op('removeEventListener','TextTrack.removeEventListener','void',arg('type','DOMString'),arg('callback','EventListener?'),arg('options','EventListenerOptions?',true)),
    ],
  },
  {
    name:'TextTrackCueList',attributes:[attr('length','unsigned long','TextTrackCueList.length')],operations:[op('item','TextTrackCueList.item','TextTrackCue?',arg('index','unsigned long'))],
  },
  {
    name:'TextTrackCue',attributes:[attr('id','DOMString','TextTrackCue.id'),attr('startTime','double','TextTrackCue.startTime'),attr('endTime','double','TextTrackCue.endTime'),attr('text','DOMString','TextTrackCue.text')],operations:[],
  },
  {
    name: 'HTMLCanvasElement', inherits: 'Element',
    attributes: [
      attr('width','any','HTMLCanvasElement.width','HTMLCanvasElement.width'),
      attr('height','any','HTMLCanvasElement.height','HTMLCanvasElement.height'),
    ],
    operations: [
      op('getContext','HTMLCanvasElement.getContext','CanvasContext?',arg('args','any',false,true)),
      op('toDataURL','HTMLCanvasElement.toDataURL','DOMString',arg('args','any',false,true)),
    ],
  },
  {
    name:'WebGLContext',attributes:[attr('canvas','HTMLCanvasElement','WebGLContext.canvas'),attr('mode','DOMString','WebGLContext.mode'),attr('drawingBufferWidth','unsigned long','WebGLContext.drawingBufferWidth'),attr('drawingBufferHeight','unsigned long','WebGLContext.drawingBufferHeight')],operations:[op('getConstant','WebGLContext.getConstant','any',arg('name','DOMString')),op('hasMethod','WebGLContext.hasMethod','boolean',arg('name','DOMString')),op('invoke','WebGLContext.invoke','any',arg('method','DOMString'),arg('args','WebGLArgument',false,true))],
  },{name:'WebGLResource',attributes:[attr('kind','DOMString','WebGLResource.kind')],operations:[]},{name:'WebGPUResource',attributes:[attr('kind','DOMString','WebGPUResource.kind'),attr('available','boolean','WebGPUResource.available')],operations:[op('invoke','WebGPUResource.invoke','any',arg('operation','DOMString'),arg('descriptor','DOMString'),arg('refs','WebGPUResource',false,true)),op('invokeAsync','WebGPUResource.invokeAsync','AudioAwaitable',arg('operation','DOMString'),arg('descriptor','DOMString'),arg('refs','WebGPUResource',false,true)),op('writeBuffer','WebGPUResource.writeBuffer','void',arg('buffer','WebGPUResource'),arg('offset','unsigned long'),arg('bytes','AudioPCMBytes'))]},{
    name: 'CanvasRenderingContext2D',
    attributes: [
      attr('canvas','HTMLCanvasElement','CanvasRenderingContext2D.canvas'),
      ...Object.keys(CANVAS_PROPS).map(name => attr(name,name==='fillStyle'||name==='strokeStyle'?'CanvasStyle':'any','CanvasRenderingContext2D.'+name,'CanvasRenderingContext2D.'+name)),
    ],
    operations: [
      ...Object.keys(CANVAS_METHODS).map(name =>op(name,'CanvasRenderingContext2D.'+name,'void',arg('args','any',false,true))),
      op('createLinearGradient','CanvasRenderingContext2D.createLinearGradient','CanvasGradient',arg('args','any',false,true)),
      op('createRadialGradient','CanvasRenderingContext2D.createRadialGradient','CanvasGradient',arg('args','any',false,true)),
      op('drawImage','CanvasRenderingContext2D.drawImage','void',arg('source','HTMLCanvasElement'),arg('args','any',false,true)),
      op('createImageData','CanvasRenderingContext2D.createImageData','CanvasImageData',arg('args','any',false,true)),
      op('getImageData','CanvasRenderingContext2D.getImageData','CanvasImageData',arg('args','any',false,true)),
      op('putImageData','CanvasRenderingContext2D.putImageData','void',arg('image','CanvasImageData'),arg('args','any',false,true)),
      op('getTransform','CanvasRenderingContext2D.getTransform','CanvasMatrix',arg('args','any',false,true)),
    ],
  },
  {name:'CanvasGradient',attributes:[],operations:[op('addColorStop','CanvasGradient.addColorStop','void',arg('offset','any'),arg('color','any'))]},
  {name:'CanvasImageData',attributes:[attr('width','unsigned long','CanvasImageData.width'),attr('height','unsigned long','CanvasImageData.height'),attr('data','CanvasPixelData','CanvasImageData.data')],operations:[]},
  {name:'CanvasPixelData',attributes:[attr('length','unsigned long','CanvasPixelData.length')],operations:[
    op('get','CanvasPixelData.get','any',arg('index','any')),
    op('setAt','CanvasPixelData.setAt','void',arg('index','any'),arg('value','any')),
    op('set','CanvasPixelData.set','void',arg('values','CanvasPixelSequence'),arg('offset','any',true)),
    op('toArray','CanvasPixelData.toArray','sequence<unsigned long>',arg('start','any',true),arg('count','any',true)),
  ]},
  {name:'CanvasMatrix',attributes:[...['a','b','c','d','e','f'].map(name=>attr(name,'double','CanvasMatrix.'+name)),attr('is2D','boolean','CanvasMatrix.is2D')],operations:[]},
];

export type ScriptLanguage = 'javascript' | 'lua';

export function classifyScriptType(type: string | null | undefined): ScriptLanguage | null {
  const normalized = (type ?? '').trim().toLowerCase();
  if (normalized === '' || normalized === 'text/javascript' || normalized === 'application/javascript' || normalized === 'module') {
    return 'javascript';
  }
  if (normalized === 'text/lua' || normalized === 'application/lua') return 'lua';
  return null;
}
