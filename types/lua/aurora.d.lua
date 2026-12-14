---@meta
-- Generated from src/engine/scripting/web-idl.ts by scripts/generate-lua-ls.mjs.
-- This describes the currently verified subset exposed by Aurora, not all browser APIs.

---@alias EventListener fun(event: Event): any
---@alias EventListenerOptions table|boolean
---@class EventInit
---@field bubbles? boolean
---@field cancelable? boolean
---@class PopStateEventInit: EventInit
---@field state? string|nil
---@class HashChangeEventInit: EventInit
---@field oldURL? string
---@field newURL? string
---@class KeyboardEventInit: EventInit
---@field key? string
---@field code? string
---@field repeat? boolean
---@field altKey? boolean
---@field ctrlKey? boolean
---@field shiftKey? boolean
---@field metaKey? boolean
---@class MouseEventInit: EventInit
---@field clientX? number
---@field clientY? number
---@field pageX? number
---@field pageY? number
---@field button? number
---@field buttons? number
---@field altKey? boolean
---@field ctrlKey? boolean
---@field shiftKey? boolean
---@field metaKey? boolean
---@field detail? integer
---@field relatedTarget? EventTarget
---@class WheelEventInit: MouseEventInit
---@field deltaX? number
---@field deltaY? number
---@field deltaMode? integer
---@class InputEventInit: EventInit
---@field data? string|nil
---@field inputType? string
---@class MutationObserverOptions
---@field childList? boolean
---@field attributes? boolean
---@field characterData? boolean
---@field subtree? boolean
---@field attributeOldValue? boolean
---@field characterDataOldValue? boolean
---@field attributeFilter? string[]

---@class EventTarget
local EventTarget = {}

---@param type string
---@param callback EventListener|nil
---@param options? EventListenerOptions|nil
---@return nil
function EventTarget:addEventListener(type, callback, options) end

---@param type string
---@param callback EventListener|nil
---@param options? EventListenerOptions|nil
---@return nil
function EventTarget:removeEventListener(type, callback, options) end

---@param event Event
---@return boolean
function EventTarget:dispatchEvent(event) end

---@class Node: EventTarget
---@field nodeValue string|nil
---@field nodeType integer (read-only)
---@field nodeName string (read-only)
---@field isConnected boolean (read-only)
---@field ownerDocument Document|nil (read-only)
---@field textContent string|nil
---@field parentNode Node|nil (read-only)
---@field parentElement Element|nil (read-only)
---@field firstChild Node|nil (read-only)
---@field lastChild Node|nil (read-only)
---@field previousSibling Node|nil (read-only)
---@field nextSibling Node|nil (read-only)
---@field previousElementSibling Element|nil (read-only)
---@field nextElementSibling Element|nil (read-only)
---@field childNodes Node[] (read-only)
local Node = {}

---@param child Node
---@return Node
function Node:appendChild(child) end

---@param node Node
---@param referenceNode? Node|nil
---@return Node
function Node:insertBefore(node, referenceNode) end

---@param newChild Node
---@param oldChild Node
---@return Node
function Node:replaceChild(newChild, oldChild) end

---@param child Node
---@return Node
function Node:removeChild(child) end

---@return boolean
function Node:hasChildNodes() end

---@param other Node|nil
---@return boolean
function Node:contains(other) end

---@param deep? boolean
---@return Node
function Node:cloneNode(deep) end

---@return Node
function Node:getRootNode() end

---@param otherNode Node|nil
---@return boolean
function Node:isEqualNode(otherNode) end

---@return nil
function Node:normalize() end

---@class Document: Node
---@field children Element[] (read-only)
---@field documentElement Element|nil (read-only)
---@field doctype Node|nil (read-only)
---@field compatMode string (read-only)
---@field forms Element[] (read-only)
---@field images Element[] (read-only)
---@field scripts Element[] (read-only)
---@field head Element|nil (read-only)
---@field body Element|nil (read-only)
---@field activeElement Element|nil (read-only)
---@field readyState string (read-only)
---@field title string
local Document = {}

---@param id string
---@return Element|nil
function Document:getElementById(id) end

---@param qualifiedName string
---@return Element[]
function Document:getElementsByTagName(qualifiedName) end

---@param elementName string
---@return Element[]
function Document:getElementsByName(elementName) end

---@param classNames string
---@return Element[]
function Document:getElementsByClassName(classNames) end

---@param selector string
---@return Element|nil
function Document:querySelector(selector) end

---@param selector string
---@return Element[]
function Document:querySelectorAll(selector) end

---@param x number
---@param y number
---@return Element|nil
function Document:elementFromPoint(x, y) end

---@param x number
---@param y number
---@return Element[]
function Document:elementsFromPoint(x, y) end

---@param tagName string
---@return Element
function Document:createElement(tagName) end

---@param namespace string|nil
---@param qualifiedName string
---@return Element
function Document:createElementNS(namespace, qualifiedName) end

---@param data string
---@return Node
function Document:createTextNode(data) end

---@param data string
---@return Node
function Document:createComment(data) end

---@return DocumentFragment
function Document:createDocumentFragment() end

---@class DocumentFragment: Node
---@field children Element[] (read-only)
---@field firstElementChild Element|nil (read-only)
---@field lastElementChild Element|nil (read-only)
local DocumentFragment = {}

---@class DOMRectReadOnly
---@field x number (read-only)
---@field y number (read-only)
---@field width number (read-only)
---@field height number (read-only)
---@field top number (read-only)
---@field right number (read-only)
---@field bottom number (read-only)
---@field left number (read-only)
local DOMRectReadOnly = {}

---@return any
function DOMRectReadOnly:toJSON() end

---@class Element: Node
---@field children Element[] (read-only)
---@field firstElementChild Element|nil (read-only)
---@field lastElementChild Element|nil (read-only)
---@field localName string (read-only)
---@field tagName string (read-only)
---@field namespaceURI string|nil (read-only)
---@field id string
---@field type string
---@field name string
---@field placeholder string
---@field defaultValue string
---@field defaultChecked boolean
---@field className string
---@field innerHTML string
---@field innerText string
---@field outerHTML string (read-only)
---@field classList DOMTokenList (read-only)
---@field dataset DOMStringMap (read-only)
---@field style CSSStyleDeclaration (read-only)
---@field value string
---@field checked boolean
---@field disabled boolean
---@field readOnly boolean
---@field hidden boolean
---@field maxLength integer (read-only)
---@field minLength integer (read-only)
---@field willValidate boolean (read-only)
---@field scrollTop number
---@field scrollLeft number
---@field scrollHeight number (read-only)
---@field scrollWidth number (read-only)
---@field clientHeight number (read-only)
---@field clientWidth number (read-only)
---@field offsetWidth number (read-only)
---@field offsetHeight number (read-only)
---@field offsetParent Element|nil (read-only)
---@field validity ValidityState (read-only)
---@field validationMessage string (read-only)
---@field required boolean
---@field async boolean
---@field open boolean
---@field returnValue string
---@field form Element|nil (read-only)
---@field elements Element[] (read-only)
local Element = {}

---@param name string
---@return string|nil
function Element:getAttribute(name) end

---@param namespace string|nil
---@param localName string
---@return string|nil
function Element:getAttributeNS(namespace, localName) end

---@return string[]
function Element:getAttributeNames() end

---@param name string
---@param value string
---@return nil
function Element:setAttribute(name, value) end

---@param namespace string|nil
---@param qualifiedName string
---@param value string
---@return nil
function Element:setAttributeNS(namespace, qualifiedName, value) end

---@param name string
---@return boolean
function Element:hasAttribute(name) end

---@param namespace string|nil
---@param localName string
---@return boolean
function Element:hasAttributeNS(namespace, localName) end

---@param name string
---@return nil
function Element:removeAttribute(name) end

---@param namespace string|nil
---@param localName string
---@return nil
function Element:removeAttributeNS(namespace, localName) end

---@param name string
---@param force? boolean
---@return boolean
function Element:toggleAttribute(name, force) end

---@param selectors string
---@return boolean
function Element:matches(selectors) end

---@param selectors string
---@return Element|nil
function Element:closest(selectors) end

---@param selectors string
---@return Element|nil
function Element:querySelector(selectors) end

---@param selectors string
---@return Element[]
function Element:querySelectorAll(selectors) end

---@return DOMRectReadOnly
function Element:getBoundingClientRect() end

---@return DOMRectReadOnly[]
function Element:getClientRects() end

---@param ... Node|string
---@return nil
function Element:append(...) end

---@param ... Node|string
---@return nil
function Element:prepend(...) end

---@param ... Node|string
---@return nil
function Element:replaceChildren(...) end

---@param ... Node|string
---@return nil
function Element:before(...) end

---@param ... Node|string
---@return nil
function Element:after(...) end

---@param ... Node|string
---@return nil
function Element:replaceWith(...) end

---@return nil
function Element:remove() end

---@return nil
function Element:show() end

---@return nil
function Element:showModal() end

---@param returnValue? string
---@return nil
function Element:close(returnValue) end

---@return nil
function Element:focus() end

---@return nil
function Element:blur() end

---@param x? number
---@param y? number
---@return nil
function Element:scroll(x, y) end

---@param x? number
---@param y? number
---@return nil
function Element:scrollTo(x, y) end

---@param x? number
---@param y? number
---@return nil
function Element:scrollBy(x, y) end

---@param alignToTop? boolean
---@return nil
function Element:scrollIntoView(alignToTop) end

---@return nil
function Element:click() end

---@return boolean
function Element:checkValidity() end

---@return boolean
function Element:reportValidity() end

---@param message string
---@return nil
function Element:setCustomValidity(message) end

---@param position string
---@param element Element
---@return Element|nil
function Element:insertAdjacentElement(position, element) end

---@param position string
---@param html string
---@return nil
function Element:insertAdjacentHTML(position, html) end

---@return nil
function Element:reset() end

---@class DOMStringMap
local DOMStringMap = {}

---@param key string
---@return string|nil
function DOMStringMap:get(key) end

---@param key string
---@param value string
---@return nil
function DOMStringMap:set(key, value) end

---@param key string
---@return boolean
function DOMStringMap:has(key) end

---@param key string
---@return boolean
function DOMStringMap:delete(key) end

---@return string[]
function DOMStringMap:keys() end

---@class DOMTokenList
---@field value string
---@field length integer (read-only)
local DOMTokenList = {}

---@param index integer
---@return string|nil
function DOMTokenList:item(index) end

---@param token string
---@return boolean
function DOMTokenList:contains(token) end

---@param ... string
---@return nil
function DOMTokenList:add(...) end

---@param ... string
---@return nil
function DOMTokenList:remove(...) end

---@param token string
---@param force? boolean
---@return boolean
function DOMTokenList:toggle(token, force) end

---@param oldToken string
---@param newToken string
---@return boolean
function DOMTokenList:replace(oldToken, newToken) end

---@class CSSStyleDeclaration
---@field cssText string
---@field length integer (read-only)
local CSSStyleDeclaration = {}

---@param index integer
---@return string
function CSSStyleDeclaration:item(index) end

---@param property string
---@return string
function CSSStyleDeclaration:getPropertyValue(property) end

---@param property string
---@return string
function CSSStyleDeclaration:getPropertyPriority(property) end

---@param property string
---@param value string|nil
---@param priority? string
---@return nil
function CSSStyleDeclaration:setProperty(property, value, priority) end

---@param property string
---@return string
function CSSStyleDeclaration:removeProperty(property) end

---@class Storage
---@field length integer (read-only)
local Storage = {}

---@param index integer
---@return string|nil
function Storage:key(index) end

---@param key string
---@return string|nil
function Storage:getItem(key) end

---@param key string
---@param value string
---@return nil
function Storage:setItem(key, value) end

---@param key string
---@return nil
function Storage:removeItem(key) end

---@return nil
function Storage:clear() end

---@class Location
---@field href string
---@field origin string (read-only)
---@field protocol string
---@field host string
---@field hostname string
---@field port string
---@field pathname string
---@field search string
---@field hash string
local Location = {}

---@param url string
---@return nil
function Location:assign(url) end

---@param url string
---@return nil
function Location:replace(url) end

---@return nil
function Location:reload() end

---@class History
---@field length integer (read-only)
---@field state string|nil (read-only)
local History = {}

---@return nil
function History:back() end

---@return nil
function History:forward() end

---@param delta? integer
---@return nil
function History:go(delta) end

---@param state string|nil
---@param title string
---@param url? string
---@return nil
function History:pushState(state, title, url) end

---@param state string|nil
---@param title string
---@param url? string
---@return nil
function History:replaceState(state, title, url) end

---@class Navigator
---@field userAgent string (read-only)
---@field language string (read-only)
---@field languages string[] (read-only)
---@field platform string (read-only)
local Navigator = {}

---@param url string
---@param data? string|nil
---@return any
function Navigator:sendBeacon(url, data) end

---@class PopStateEvent: Event
---@field state string|nil (read-only)
local PopStateEvent = {}

---@class HashChangeEvent: Event
---@field oldURL string (read-only)
---@field newURL string (read-only)
local HashChangeEvent = {}

---@class URL
---@field href string
---@field origin string (read-only)
---@field searchParams URLSearchParams (read-only)
---@field protocol string
---@field username string
---@field password string
---@field host string
---@field hostname string
---@field port string
---@field pathname string
---@field search string
---@field hash string
local URLObject = {}

---@return string
function URLObject:toString() end

---@return string
function URLObject:toJSON() end

---@class URLSearchParams
local URLSearchParamsObject = {}

---@param name string
---@param value string
---@return nil
function URLSearchParamsObject:append(name, value) end

---@param name string
---@return nil
function URLSearchParamsObject:delete(name) end

---@param name string
---@return string|nil
function URLSearchParamsObject:get(name) end

---@param name string
---@return string[]
function URLSearchParamsObject:getAll(name) end

---@param name string
---@return boolean
function URLSearchParamsObject:has(name) end

---@return string[]
function URLSearchParamsObject:keys() end

---@return string[]
function URLSearchParamsObject:values() end

---@return string[][]
function URLSearchParamsObject:entries() end

---@param name string
---@param value string
---@return nil
function URLSearchParamsObject:set(name, value) end

---@return nil
function URLSearchParamsObject:sort() end

---@return string
function URLSearchParamsObject:toString() end

---@class FormData
local FormDataObject = {}

---@param name string
---@param value string
---@return nil
function FormDataObject:append(name, value) end

---@param name string
---@return nil
function FormDataObject:delete(name) end

---@param name string
---@return string|nil
function FormDataObject:get(name) end

---@param name string
---@return string[]
function FormDataObject:getAll(name) end

---@param name string
---@return boolean
function FormDataObject:has(name) end

---@return string[]
function FormDataObject:keys() end

---@return string[]
function FormDataObject:values() end

---@return string[][]
function FormDataObject:entries() end

---@param name string
---@param value string
---@return nil
function FormDataObject:set(name, value) end

---@class ValidityState
---@field valueMissing boolean (read-only)
---@field typeMismatch boolean (read-only)
---@field patternMismatch boolean (read-only)
---@field tooLong boolean (read-only)
---@field tooShort boolean (read-only)
---@field stepMismatch boolean (read-only)
---@field rangeUnderflow boolean (read-only)
---@field rangeOverflow boolean (read-only)
---@field badInput boolean (read-only)
---@field customError boolean (read-only)
---@field valid boolean (read-only)
local ValidityState = {}

---@class Performance
local Performance = {}

---@return number
function Performance:now() end

---@class Event
---@field type string (read-only)
---@field target EventTarget|nil (read-only)
---@field srcElement EventTarget|nil (read-only)
---@field currentTarget EventTarget|nil (read-only)
---@field eventPhase integer (read-only)
---@field bubbles boolean (read-only)
---@field cancelable boolean (read-only)
---@field defaultPrevented boolean (read-only)
---@field key string (read-only)
---@field code string (read-only)
---@field repeat boolean (read-only)
---@field altKey boolean (read-only)
---@field ctrlKey boolean (read-only)
---@field shiftKey boolean (read-only)
---@field metaKey boolean (read-only)
---@field clientX number (read-only)
---@field clientY number (read-only)
---@field pageX number (read-only)
---@field pageY number (read-only)
---@field button integer (read-only)
---@field buttons integer (read-only)
---@field deltaX number (read-only)
---@field deltaY number (read-only)
---@field deltaMode integer (read-only)
---@field data string|nil (read-only)
---@field inputType string (read-only)
---@field detail any (read-only)
---@field relatedTarget EventTarget|nil (read-only)
local Event = {}

---@return EventTarget[]
function Event:composedPath() end

---@return nil
function Event:preventDefault() end

---@return nil
function Event:stopPropagation() end

---@return nil
function Event:stopImmediatePropagation() end

---@class MutationObserver
local MutationObserver = {}

---@param target Node
---@param options? MutationObserverOptions|nil
---@return nil
function MutationObserver:observe(target, options) end

---@return nil
function MutationObserver:disconnect() end

---@return MutationRecord[]
function MutationObserver:takeRecords() end

---@class MutationRecord
---@field type string (read-only)
---@field target Node (read-only)
---@field addedNodes Node[] (read-only)
---@field removedNodes Node[] (read-only)
---@field previousSibling Node|nil (read-only)
---@field nextSibling Node|nil (read-only)
---@field attributeName string|nil (read-only)
---@field attributeNamespace string|nil (read-only)
---@field oldValue string|nil (read-only)
local MutationRecord = {}

---@class Window: EventTarget
---@field document Document (read-only)
---@field innerWidth integer (read-only)
---@field innerHeight integer (read-only)
---@field outerWidth integer (read-only)
---@field outerHeight integer (read-only)
---@field devicePixelRatio number (read-only)
---@field scrollX number (read-only)
---@field scrollY number (read-only)
---@field pageXOffset number (read-only)
---@field pageYOffset number (read-only)
---@field localStorage Storage (read-only)
---@field sessionStorage Storage (read-only)
---@field location Location (read-only)
---@field history History (read-only)
---@field navigator Navigator (read-only)
---@field performance Performance (read-only)
local Window = {}

---@param callback fun(...: any): any
---@param delay? integer
---@return integer
function Window:setTimeout(callback, delay) end

---@param callback fun(...: any): any
---@param delay? integer
---@return integer
function Window:setInterval(callback, delay) end

---@param callback fun(...: any): any
---@return nil
function Window:queueMicrotask(callback) end

---@param id integer
---@return nil
function Window:clearTimeout(id) end

---@param id integer
---@return nil
function Window:clearInterval(id) end

---@param callback fun(...: any): any
---@return integer
function Window:requestAnimationFrame(callback) end

---@param id integer
---@return nil
function Window:cancelAnimationFrame(id) end

---@param x? number
---@param y? number
---@return nil
function Window:scrollTo(x, y) end

---@param x? number
---@param y? number
---@return nil
function Window:scrollBy(x, y) end

---@param query string
---@return MediaQueryList
function Window:matchMedia(query) end

---@class MediaQueryList: EventTarget
---@field media string (read-only)
---@field matches boolean (read-only)
---@field onchange EventListener|nil
local MediaQueryList = {}

---@param callback EventListener|nil
---@return nil
function MediaQueryList:addListener(callback) end

---@param callback EventListener|nil
---@return nil
function MediaQueryList:removeListener(callback) end

---@class MediaQueryListEvent: Event
---@field media string (read-only)
---@field matches boolean (read-only)
local MediaQueryListEvent = {}

---@class Console
local Console = {}

---@param ... any
---@return nil
function Console:log(...) end

---@param ... any
---@return nil
function Console:info(...) end

---@param ... any
---@return nil
function Console:warn(...) end

---@param ... any
---@return nil
function Console:error(...) end

---@class AuroraFetchRequest
-- Opaque, one-use token returned by fetch; only the task that created it may await it.

---@class AuroraFetchOptions
---@field method? string
---@field body? string
---@field headers? table[] Array of {name, value} string pairs.

---@class AuroraFetchResponse
---@field status integer
---@field ok boolean
---@field url string
---@field bodyUsed boolean
---@field text fun(): string
---@field json fun(): any

---@class AuroraJSON
---@field null table Sentinel used for JSON null values returned by fetch().json().

---@class AuroraTask
---@field spawn fun(callback: fun(...: any): any, ...: any): thread
---@field wait fun(milliseconds?: number): boolean
---@field await fun(request: AuroraFetchRequest): AuroraFetchResponse
---@field cancel fun(thread: thread): boolean

---@type Document
document = nil

---@type Window
window = nil

---@type Navigator
navigator = nil

---@type Console
console = nil

---@type fun(callback: fun(records: MutationRecord[], observer: MutationObserver): any): MutationObserver
MutationObserver = nil

---@type fun(url: string, base?: string): URL
URL = nil

---@type fun(init?: string): URLSearchParams
URLSearchParams = nil

---@type fun(form?: Element): FormData
FormData = nil

---@type fun(type: string, eventInitDict?: EventInit): Event
Event = nil

---@type fun(type: string, keyboardEventInitDict?: KeyboardEventInit): Event
KeyboardEvent = nil

---@type fun(type: string, mouseEventInitDict?: MouseEventInit): Event
MouseEvent = nil

---@type fun(type: string, wheelEventInitDict?: WheelEventInit): Event
WheelEvent = nil

---@type fun(type: string, inputEventInitDict?: InputEventInit): Event
InputEvent = nil

---@type fun(type: string, popStateEventInitDict?: PopStateEventInit): PopStateEvent
PopStateEvent = nil

---@type fun(type: string, hashChangeEventInitDict?: HashChangeEventInit): HashChangeEvent
HashChangeEvent = nil

---@type AuroraTask
task = nil

---@type AuroraJSON
json = nil

---@param ... any
---@return nil
function print(...) end

---@param url string
---@param options? AuroraFetchOptions
---@return AuroraFetchRequest
function fetch(url, options) end

---@param callback fun(...: any): any
---@param delay? integer
---@return integer
function setTimeout(callback, delay) end

---@param callback fun(...: any): any
---@param delay? integer
---@return integer
function setInterval(callback, delay) end

---@param id integer
---@return nil
function clearTimeout(id) end

---@param id integer
---@return nil
function clearInterval(id) end

---@param callback fun(timestamp: number): any
---@return integer
function requestAnimationFrame(callback) end

---@param id integer
---@return nil
function cancelAnimationFrame(id) end

---@param callback fun(...: any): any
---@return nil
function queueMicrotask(callback) end
