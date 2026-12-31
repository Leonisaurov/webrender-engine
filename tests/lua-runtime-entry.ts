import assert from 'node:assert/strict';
import { StyleEngine } from '../src/engine/css/cascade';
import {
  createSelectorMatchBudget, matchForStyle, matchesSelector, parseSelectorList,
} from '../src/engine/css/matcher';
import { parseStylesheet } from '../src/engine/css/parser';
import {
  Document, DomNode, Element, domHooks, elementWithStyle, getAssociatedFormControls,
} from '../src/engine/dom/nodes';
import { EngineEvent, dispatchEvent } from '../src/engine/events/events';
import '../src/engine/html/parser';
import { MAX_LUA_HOST_SEQUENCE_LENGTH } from '../src/engine/lua/bindings';
import { LuaScriptRuntime } from '../src/engine/lua/runtime';
import { EngineSessionHistory } from '../src/engine/scripting/history';
import { EngineNavigator } from '../src/engine/scripting/navigator';

const timers = new Map<number, { kind: string; callback: () => void; delay: number }>();
const errors: Array<{ error: unknown; source: string }> = [];
const describeLuaError = (error: unknown): string => {
  if (error instanceof Error) return error.stack ?? error.message;
  try { return JSON.stringify(error); } catch { return String(error); }
};
const logs: Array<{ parts: unknown[]; level: string }> = [];
let activeRuntime: LuaScriptRuntime | null = null;
let recursiveDispatch = false;
let nextTimer = 1;
let reloadCount = 0;

const wideFormTree = elementWithStyle('form');
let wideTreeChildReads = 0;
wideFormTree.childNodes = new Proxy(
  Array.from({ length: 8 }, () => elementWithStyle('div')),
  {
    get(target, property, receiver) {
      if (typeof property === 'string' && /^\d+$/.test(property)) wideTreeChildReads++;
      return Reflect.get(target, property, receiver);
    },
  },
);
assert.throws(() => getAssociatedFormControls(wideFormTree, 1), /1-node limit/);
assert.equal(wideTreeChildReads, 1, 'form traversal checks its node budget before reading later siblings');

const engine: any = {
  currentUrl: 'https://aurora.test/app/index.html',
  navigator: new EngineNavigator(),
  setHistoryUrl(url: string) { this.currentUrl = url; },
  loadUrl(url: string, navigation: any) {
    this.currentUrl = url;
    this.sessionHistory.commitNavigation(url, navigation);
  },
  reloadDocument() { reloadCount++; },
  windowEventTarget: Object.freeze({ __auroraLuaWindow: true, __auroraWindowTarget: true }),
  viewport: { width: 800, height: 600 },
  evaluateMediaQuery(query: string) {
    return query === '(min-width: 700px)' && this.viewport.width >= 700;
  },
  invalidateGuard: 0,
  focusedElement: null as any,
  requestFocus(target: any) { this.focusedElement = target; },
  invalidateScopedDom() {},
  invalidate() {},
  requestPaint() {},
  reportError(error: unknown, source: string) { errors.push({ error, source }); },
  log(parts: unknown[], level: string) {
    logs.push({ parts, level });
    if (recursiveDispatch && (parts[0] === 'outer' || parts[0] === 'nested')) {
      activeRuntime?.dispatchWindowEvent(new EngineEvent('recurse'));
    }
  },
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
engine.sessionHistory = new EngineSessionHistory(engine);
engine.sessionHistory.commitNavigation(engine.currentUrl, { kind: 'replace' });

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

const composedPathOverflowRoot = document.createElement('div');
let composedPathOverflowTarget = composedPathOverflowRoot;
for (let index = 0; index < MAX_LUA_HOST_SEQUENCE_LENGTH; index++) {
  const child = document.createElement('div');
  child.parentNode = composedPathOverflowTarget;
  child.ownerDocument = document;
  composedPathOverflowTarget.childNodes.push(child);
  composedPathOverflowTarget = child;
}

const runtime = await LuaScriptRuntime.create(engine);
activeRuntime = runtime;
engine.luaRuntime = runtime;
const originalRuntimeExecute = runtime.execute.bind(runtime);
(runtime as any).execute = async (source: string, filename?: string): Promise<boolean> => {
  const previousErrorCount = errors.length;
  const succeeded = await originalRuntimeExecute(source, filename);
  if (!succeeded && errors.length > previousErrorCount) {
    const latest = errors.slice(previousErrorCount).map((entry) => `${entry.source}: ${describeLuaError(entry.error)}`).join('\\n');
    console.error(`LUA_RUNTIME_EXECUTE_FAILED ${filename ?? '<inline>'}: ${latest}`);
  }
  return succeeded;
};
(runtime as any).setGlobal('composedPathOverflowTarget', composedPathOverflowTarget);
const source = `
  assert(_VERSION == "Lua 5.4")
  assert(type(document:getElementById("go")) == "userdata")
  local button = document:getElementById("go")
  assert(button == document:querySelector("#go"))
  assert(button.nodeType == 1)
  local siblings = document:createElement("div")
  local leftSibling = document:createElement("i")
  local textGap = document:createTextNode("gap")
  local middleSibling = document:createElement("b")
  local commentGap = document:createComment("gap")
  local rightSibling = document:createElement("u")
  siblings:append(leftSibling, textGap, middleSibling, commentGap, rightSibling)
  assert(leftSibling.previousElementSibling == nil and leftSibling.nextElementSibling == middleSibling)
  assert(textGap.previousElementSibling == leftSibling and textGap.nextElementSibling == middleSibling)
  assert(middleSibling.previousElementSibling == leftSibling and middleSibling.nextElementSibling == rightSibling)
  assert(rightSibling.previousElementSibling == middleSibling and rightSibling.nextElementSibling == nil)
  local namespacedAttributes = document:createElementNS("http://www.w3.org/2000/svg", "svg:use")
  local xlinkNamespace = "http://www.w3.org/1999/xlink"
  local otherNamespace = "urn:other-attributes"
  local namespaceObserver = MutationObserver(function() end)
  namespaceObserver:observe(namespacedAttributes, { attributes = true, attributeOldValue = true })
  namespacedAttributes:setAttributeNS(xlinkNamespace, "xlink:href", "#first")
  namespacedAttributes:setAttributeNS(xlinkNamespace, "other:href", "#second")
  namespacedAttributes:setAttributeNS(otherNamespace, "alt:href", "#other")
  namespacedAttributes:setAttributeNS(nil, "href", "#plain")
  assert(namespacedAttributes:getAttributeNS(xlinkNamespace, "href") == "#second"
    and not namespacedAttributes:hasAttribute("xlink:href")
    and namespacedAttributes:getAttribute("other:href") == "#second",
    "setting an existing namespace/local name replaces its qualified prefix")
  assert(namespacedAttributes:getAttributeNS(otherNamespace, "href") == "#other"
    and namespacedAttributes:getAttributeNS(nil, "href") == "#plain"
    and namespacedAttributes:hasAttributeNS(nil, "href"),
    "attributes with a shared local name remain distinct across namespaces")
  namespacedAttributes:removeAttributeNS(xlinkNamespace, "href")
  assert(namespacedAttributes:getAttributeNS(xlinkNamespace, "href") == nil
    and namespacedAttributes:getAttributeNS(otherNamespace, "href") == "#other"
    and namespacedAttributes:getAttributeNS(nil, "href") == "#plain",
    "removeAttributeNS removes only the matching namespace and local name")
  local namespaceRecords = namespaceObserver:takeRecords()
  assert(#namespaceRecords == 5 and namespaceRecords[1].attributeName == "xlink:href"
    and namespaceRecords[2].attributeName == "other:href" and namespaceRecords[2].oldValue == "#first"
    and namespaceRecords[2].attributeNamespace == xlinkNamespace
    and namespaceRecords[5].attributeName == "other:href",
    "namespace attribute changes preserve MutationObserver records")
  assert(siblings.firstElementChild == leftSibling and siblings.lastElementChild == rightSibling)
  local emptyChildren = document:createElement("div")
  assert(emptyChildren.firstElementChild == nil and emptyChildren.lastElementChild == nil)
  local formsHost = document:createElement("div")
  local firstForm = document:createElement("form")
  local secondForm = document:createElement("form")
  formsHost:append(firstForm, document:createElement("span"), secondForm)
  document.body:appendChild(formsHost)
  local formsSnapshot = document.forms
  assert(#formsSnapshot == 2 and formsSnapshot[1] == firstForm and formsSnapshot[2] == secondForm,
    "Document.forms returns matching forms in tree order")
  formsHost:removeChild(firstForm)
  local currentForms = document.forms
  assert(#formsSnapshot == 2 and formsSnapshot[1] == firstForm
    and #currentForms == 1 and currentForms[1] == secondForm,
    "Document.forms returns a stable snapshot after later DOM changes")
  local formElementsHost = document:createElement("div")
  local formElementsForm = document:createElement("form")
  local formElementsInput = document:createElement("input")
  local formElementsButton = document:createElement("button")
  local formElementsOption = document:createElement("option")
  local externalFormControl = document:createElement("textarea")
  formElementsForm.id = "lua-form-elements"
  externalFormControl:setAttribute("form", "lua-form-elements")
  formElementsForm:append(formElementsInput, formElementsOption, formElementsButton)
  formElementsHost:append(formElementsForm, externalFormControl)
  document.body:appendChild(formElementsHost)
  local formElementsSnapshot = formElementsForm.elements
  assert(#formElementsSnapshot == 3 and formElementsSnapshot[1] == formElementsInput
    and formElementsSnapshot[2] == formElementsButton and formElementsSnapshot[3] == externalFormControl,
    "form.elements snapshots supported controls in tree order, including external controls but excluding options")
  externalFormControl:setAttribute("form", "another-form")
  local currentFormElements = formElementsForm.elements
  assert(#formElementsSnapshot == 3 and formElementsSnapshot[3] == externalFormControl
    and #currentFormElements == 2 and currentFormElements[1] == formElementsInput
    and currentFormElements[2] == formElementsButton and #formElementsHost.elements == 0,
    "form.elements snapshots stay stable and non-form elements return an empty sequence")
  local namesHost = document:createElement("div")
  local firstNamed = document:createElement("input")
  local wrongCaseNamed = document:createElement("input")
  local secondNamed = document:createElement("button")
  firstNamed:setAttribute("name", "aurora-query-name")
  wrongCaseNamed:setAttribute("name", "Aurora-query-name")
  secondNamed:setAttribute("name", "aurora-query-name")
  namesHost:append(firstNamed, wrongCaseNamed, secondNamed)
  document.body:appendChild(namesHost)
  local namedSnapshot = document:getElementsByName("aurora-query-name")
  assert(#namedSnapshot == 2 and namedSnapshot[1] == firstNamed and namedSnapshot[2] == secondNamed,
    "Document.getElementsByName matches exact values in tree order")
  firstNamed:setAttribute("name", "changed-name")
  local currentNamed = document:getElementsByName("aurora-query-name")
  assert(#namedSnapshot == 2 and namedSnapshot[1] == firstNamed and #currentNamed == 1
    and currentNamed[1] == secondNamed,
    "Document.getElementsByName returns a snapshot unaffected by later mutations")
  local assetsHost = document:createElement("div")
  local firstImage = document:createElement("img")
  local secondImage = document:createElement("img")
  local firstScript = document:createElement("script")
  local secondScript = document:createElement("script")
  assetsHost:append(firstImage, secondImage, firstScript, secondScript)
  document.body:appendChild(assetsHost)
  local imagesSnapshot = document.images
  local scriptsSnapshot = document.scripts
  assert(#imagesSnapshot == 2 and imagesSnapshot[1] == firstImage and imagesSnapshot[2] == secondImage,
    "Document.images returns matching elements in tree order")
  assert(#scriptsSnapshot == 2 and scriptsSnapshot[1] == firstScript and scriptsSnapshot[2] == secondScript,
    "Document.scripts returns matching elements in tree order")
  assetsHost:removeChild(firstImage)
  assetsHost:removeChild(firstScript)
  local currentImages = document.images
  local currentScripts = document.scripts
  assert(#imagesSnapshot == 2 and imagesSnapshot[1] == firstImage
    and #currentImages == 1 and currentImages[1] == secondImage,
    "Document.images remains a snapshot after later DOM changes")
  assert(#scriptsSnapshot == 2 and scriptsSnapshot[1] == firstScript
    and #currentScripts == 1 and currentScripts[1] == secondScript,
    "Document.scripts remains a snapshot after later DOM changes")
  local datasetHost = document:createElement("div")
  datasetHost:setAttribute("data-user-id", "Ada")
  document.body:appendChild(datasetHost)
  local dataset = datasetHost.dataset
  assert(dataset == datasetHost.dataset and dataset:get("userId") == "Ada"
    and dataset:get("missing") == nil and dataset:has("userId"),
    "Element.dataset is a stable live facade with camelCase lookup and nil for absent keys")
  local datasetObserver = MutationObserver(function() end)
  datasetObserver:observe(datasetHost, { attributes = true, attributeOldValue = true })
  dataset:set("luaValue", "visible")
  local datasetRecords = datasetObserver:takeRecords()
  assert(datasetHost:getAttribute("data-lua-value") == "visible" and #datasetRecords == 1
    and datasetRecords[1].attributeName == "data-lua-value" and datasetRecords[1].oldValue == nil,
    "DOMStringMap writes data-* attributes through MutationObserver")
  local datasetSnapshot = dataset:keys()
  assert(#datasetSnapshot == 2 and datasetSnapshot[1] == "userId" and datasetSnapshot[2] == "luaValue",
    "DOMStringMap.keys returns data-* keys in attribute order")
  datasetHost:setAttribute("data-added-after-snapshot", "live")
  assert(#datasetSnapshot == 2 and dataset:get("addedAfterSnapshot") == "live"
    and #dataset:keys() == 3,
    "DOMStringMap reads external mutations while keys snapshots remain stable")
  assert(dataset:delete("addedAfterSnapshot") and not dataset:has("addedAfterSnapshot")
    and not dataset:delete("missing"),
    "DOMStringMap.delete removes an existing key and reports absent keys")
  datasetObserver:disconnect()
  local formOwner = document:createElement("form")
  formOwner.id = "lua-associated-form"
  local formContainer = document:createElement("section")
  formContainer:appendChild(formOwner)
  document.body:appendChild(formContainer)
  local formControl = document:createElement("input")
  formOwner:appendChild(formControl)
  assert(formControl.form == formOwner and document:createElement("input").form == nil,
    "Element.form returns the ancestor form only for an associated control")
  local formSelect = document:createElement("select")
  local formOption = document:createElement("option")
  formSelect:appendChild(formOption)
  formOwner:appendChild(formSelect)
  assert(formOption.form == formOwner, "option.form follows its owning select")
  formControl:setAttribute("form", "missing-form")
  assert(formControl.form == nil, "an unresolved explicit form attribute overrides its ancestor form")
  formControl:setAttribute("form", "")
  assert(formControl.form == nil, "an empty explicit form attribute does not fall back to the ancestor")
  formControl:removeAttribute("form")
  local externalFormControl = document:createElement("input")
  externalFormControl:setAttribute("form", "lua-associated-form")
  formContainer:appendChild(externalFormControl)
  assert(externalFormControl.form == formOwner, "the form attribute associates an external control in the same tree")
  formOwner.id = "renamed-form"
  assert(externalFormControl.form == nil, "form association reflects a changed form id without stale caching")
  formOwner.id = "lua-associated-form"
  assert(externalFormControl.form == formOwner, "form association updates when the form id is restored")
  assert(document:createElement("div").form == nil,
    "non-controls do not expose an associated form")
  local formWriteOk = pcall(function() formControl.form = nil end)
  assert(not formWriteOk, "Element.form is read-only")
  local requiredControl = document:createElement("input")
  assert(not requiredControl.required and requiredControl:checkValidity()
    and requiredControl.validity.valid and not requiredControl.validity.valueMissing and requiredControl.willValidate,
    "an empty optional control has no active validation flags")
  requiredControl.required = true
  assert(requiredControl.required and requiredControl:hasAttribute("required")
    and not requiredControl:checkValidity(),
    "Element.required adds the required attribute and rejects an empty control")
  local invalidEventCount = 0
  local invalidEventMetadataOk = true
  requiredControl:addEventListener("invalid", function(event)
    invalidEventCount = invalidEventCount + 1
    invalidEventMetadataOk = invalidEventMetadataOk and event.type == "invalid"
      and event.target == requiredControl and event.currentTarget == requiredControl
      and event.eventPhase == 2 and not event.bubbles and event.cancelable
    event:preventDefault()
    invalidEventMetadataOk = invalidEventMetadataOk and event.defaultPrevented
  end)
  local checkValidityDispatchesInvalid = not requiredControl:checkValidity() and invalidEventCount == 1
  local reportValidityDispatchesInvalid = not requiredControl:reportValidity() and invalidEventCount == 2
  assert(checkValidityDispatchesInvalid and reportValidityDispatchesInvalid and invalidEventMetadataOk
    and not requiredControl.validity.valid,
    "checkValidity and reportValidity emit cancelable non-bubbling invalid without changing validity")
  requiredControl.value = "ready"
  assert(requiredControl:checkValidity(), "a non-empty required control is valid")
  requiredControl.required = false
  assert(not requiredControl.required and not requiredControl:hasAttribute("required")
    and requiredControl:checkValidity(),
    "clearing Element.required removes the attribute")
  requiredControl.value = ""
  requiredControl.required = true
  local invalidValidity = requiredControl.validity
  assert(not invalidValidity.valid and invalidValidity.valueMissing and not invalidValidity.typeMismatch
    and not invalidValidity.patternMismatch and not invalidValidity.tooLong and not invalidValidity.tooShort
    and not invalidValidity.stepMismatch
    and not invalidValidity.rangeUnderflow
    and not invalidValidity.rangeOverflow and not invalidValidity.badInput and not invalidValidity.customError,
    "ValidityState reports valueMissing for an empty required control and keeps other flags false")
  requiredControl.readOnly = true
  assert(requiredControl.readOnly and requiredControl:hasAttribute("readonly")
    and not requiredControl.willValidate and requiredControl:checkValidity() and requiredControl.validity.valid
    and not requiredControl.validity.valueMissing and not invalidValidity.valid and invalidValidity.valueMissing,
    "Element.readOnly adds the readonly attribute and exempts an empty required control from validation")
  local validityWriteOk = pcall(function() invalidValidity.valueMissing = false end)
  assert(not validityWriteOk and invalidValidity.valueMissing,
    "ValidityState snapshot flags are read-only in Lua")
  local tooShortScriptValue = document:createElement("input")
  tooShortScriptValue.type = "text"
  tooShortScriptValue:setAttribute("minlength", "3")
  tooShortScriptValue.value = "ab"
  local minLengthWriteOk = pcall(function() tooShortScriptValue.minLength = 4 end)
  assert(not minLengthWriteOk and tooShortScriptValue.minLength == 3
    and not tooShortScriptValue.validity.tooShort,
    "minLength reflects its attribute and scripted short values do not set tooShort")
  local disabledRequired = document:createElement("input")
  disabledRequired.required = true
  disabledRequired.disabled = true
  assert(not disabledRequired.willValidate and disabledRequired.validity.valid and not disabledRequired.validity.valueMissing,
    "disabled controls expose no active validation flags")
  disabledRequired:setCustomValidity("disabled error")
  local barredInvalidEvents = 0
  disabledRequired:addEventListener("invalid", function() barredInvalidEvents = barredInvalidEvents + 1 end)
  assert(disabledRequired:checkValidity() and disabledRequired:reportValidity() and barredInvalidEvents == 0
    and disabledRequired.validity.customError,
    "disabled controls bypass both validation methods without emitting invalid")
  for _, inputType in ipairs({ "hidden", "button", "reset", "image" }) do
    local barredInput = document:createElement("input")
    barredInput.type = inputType
    barredInput.required = true
    assert(not barredInput.willValidate and barredInput:checkValidity() and not barredInput.validity.valueMissing,
      "barred input types do not participate in constraint validation")
  end
  local submitInput = document:createElement("input")
  submitInput.type = "submit"
  assert(submitInput.willValidate and document:createElement("button").willValidate,
    "submit inputs and buttons remain validation candidates")
  local customValidityControl = document:createElement("input")
  customValidityControl:setCustomValidity("manual validation error")
  local customValiditySnapshot = customValidityControl.validity
  assert(customValiditySnapshot.customError and not customValiditySnapshot.valid
    and customValidityControl.validationMessage == "manual validation error"
    and not customValidityControl:checkValidity(),
    "setCustomValidity reports the custom error and message")
  customValidityControl:setCustomValidity("")
  assert(customValidityControl.validity.valid and not customValidityControl.validity.customError
    and customValidityControl.validationMessage == "" and customValiditySnapshot.customError,
    "clearing setCustomValidity preserves the earlier validity snapshot")
  customValidityControl:setCustomValidity("disabled error")
  customValidityControl.disabled = true
  assert(customValidityControl.validity.customError and not customValidityControl.validity.valid
    and customValidityControl:checkValidity() and customValidityControl.validationMessage == "",
    "disabled controls retain customError but bypass checkValidity and hide validationMessage")
  local hiddenCustomError = document:createElement("input")
  hiddenCustomError.type = "hidden"
  hiddenCustomError:setCustomValidity("hidden error")
  local hiddenInvalidEvents = 0
  hiddenCustomError:addEventListener("invalid", function() hiddenInvalidEvents = hiddenInvalidEvents + 1 end)
  assert(not hiddenCustomError.willValidate and hiddenCustomError.validity.customError
    and not hiddenCustomError.validity.valid and hiddenCustomError:checkValidity()
    and hiddenCustomError:reportValidity() and hiddenInvalidEvents == 0
    and hiddenCustomError.validationMessage == "",
    "barred controls retain customError while checkValidity bypasses them")
  requiredControl.readOnly = false
  assert(not requiredControl.readOnly and not requiredControl:hasAttribute("readonly")
    and not requiredControl:checkValidity(),
    "clearing Element.readOnly restores required validation")
  local emailValidity = document:createElement("input")
  emailValidity.type = "email"
  emailValidity.value = "not-an-email"
  assert(emailValidity.validity.typeMismatch and not emailValidity.validity.valid,
    "ValidityState reports invalid email input as typeMismatch")
  local patternValidity = document:createElement("input")
  patternValidity:setAttribute("pattern", "[0-9]+")
  patternValidity.value = "abc"
  assert(patternValidity.validity.patternMismatch and not patternValidity.validity.valid,
    "ValidityState reports a failed pattern")
  local numberValidity = document:createElement("input")
  numberValidity.type = "number"
  numberValidity.value = "abc"
  assert(numberValidity.validity.badInput, "ValidityState reports unparsable number input as badInput")
  numberValidity.value = "1.5"
  assert(numberValidity.validity.stepMismatch and not numberValidity.validity.valid,
    "ValidityState applies the default number step of one")
  numberValidity:setAttribute("step", "any")
  assert(not numberValidity.validity.stepMismatch and numberValidity.validity.valid,
    "step=any disables stepMismatch")
  numberValidity:setAttribute("min", "0.1")
  numberValidity:setAttribute("step", "0.2")
  numberValidity.value = "0.3"
  assert(not numberValidity.validity.stepMismatch,
    "ValidityState accepts decimal values aligned to a step from min")
  numberValidity.value = "0.4"
  assert(numberValidity.validity.stepMismatch,
    "ValidityState reports values misaligned to a decimal step")
  numberValidity:setAttribute("step", "0")
  assert(numberValidity.validity.stepMismatch,
    "an invalid non-positive step falls back to the default step")
  numberValidity:setAttribute("min", "5")
  numberValidity.value = "3"
  assert(numberValidity.validity.rangeUnderflow and not numberValidity.validity.rangeOverflow,
    "ValidityState reports values below min as rangeUnderflow")
  numberValidity:setAttribute("max", "4")
  numberValidity.value = "6"
  assert(numberValidity.validity.rangeOverflow and not numberValidity.validity.rangeUnderflow,
    "ValidityState reports values above max as rangeOverflow")
  local valueBaseValidity = document:createElement("input")
  valueBaseValidity.type = "number"
  valueBaseValidity:setAttribute("value", "0.25")
  valueBaseValidity:setAttribute("step", "0.5")
  valueBaseValidity.value = "0.75"
  assert(not valueBaseValidity.validity.stepMismatch,
    "ValidityState uses the value content attribute as step base when min is absent")
  local tooLongValidity = document:createElement("input")
  tooLongValidity:setAttribute("maxlength", "2")
  tooLongValidity.value = "long"
  assert(not tooLongValidity.validity.tooLong and tooLongValidity.validity.valid,
    "script-set values above maxlength do not set tooLong")
  local namedForm = document:createElement("form")
  local namedControl = document:createElement("input")
  namedControl.name = "lua-name"
  namedControl.value = "Ada"
  namedForm:appendChild(namedControl)
  local namedData = FormData(namedForm)
  assert(namedControl.name == "lua-name" and namedControl:hasAttribute("name")
    and namedData:get("lua-name") == "Ada",
    "Element.name reflects the name attribute and supplies the FormData key")
  local defaultsForm = document:createElement("form")
  local defaultInput = document:createElement("input")
  local defaultTextarea = document:createElement("textarea")
  local defaultCheckbox = document:createElement("input")
  defaultCheckbox.type = "checkbox"
  defaultInput.defaultValue = "initial input"
  defaultTextarea.defaultValue = "initial textarea"
  defaultCheckbox.defaultChecked = true
  defaultsForm:append(defaultInput, defaultTextarea, defaultCheckbox)
  assert(defaultInput.defaultValue == "initial input" and defaultInput.value == "initial input"
    and defaultTextarea.defaultValue == "initial textarea" and defaultTextarea.value == "initial textarea"
    and defaultCheckbox.defaultChecked and defaultCheckbox.checked,
    "defaultValue and defaultChecked initialize live form control values")
  defaultInput.value = "edited input"
  defaultInput.defaultValue = "reset input"
  defaultTextarea.value = "edited textarea"
  defaultTextarea.defaultValue = "reset textarea"
  defaultCheckbox.checked = false
  defaultCheckbox.defaultChecked = true
  assert(defaultInput.value == "edited input" and defaultInput.defaultValue == "reset input"
    and defaultTextarea.value == "edited textarea" and defaultTextarea.defaultValue == "reset textarea"
    and not defaultCheckbox.checked and defaultCheckbox.defaultChecked,
    "changing default values leaves dirty live input, textarea, and checkbox state intact")
  defaultsForm:reset()
  assert(defaultInput.value == "reset input" and defaultTextarea.value == "reset textarea"
    and defaultCheckbox.checked and defaultCheckbox.defaultChecked,
    "form.reset restores input, textarea, and checkbox defaults")
  defaultInput.defaultValue = "updated after reset"
  defaultTextarea.defaultValue = "updated after reset"
  defaultCheckbox.defaultChecked = false
  assert(defaultInput.value == "updated after reset" and defaultTextarea.value == "updated after reset"
    and not defaultCheckbox.checked and not defaultCheckbox.defaultChecked,
    "form.reset clears the dirty live-value state")
  local radioDefaultsForm = document:createElement("form")
  local firstDefaultRadio = document:createElement("input")
  local secondDefaultRadio = document:createElement("input")
  firstDefaultRadio.type = "radio"
  secondDefaultRadio.type = "radio"
  firstDefaultRadio.name = "default-radio-group"
  secondDefaultRadio.name = "default-radio-group"
  radioDefaultsForm:append(firstDefaultRadio, secondDefaultRadio)
  firstDefaultRadio.defaultChecked = true
  secondDefaultRadio.defaultChecked = true
  assert(firstDefaultRadio.defaultChecked and secondDefaultRadio.defaultChecked
    and not firstDefaultRadio.checked and secondDefaultRadio.checked,
    "checking a radio default unchecks other live radios in the group")
  firstDefaultRadio.checked = true
  assert(firstDefaultRadio.checked and not secondDefaultRadio.checked,
    "setting a radio checked property preserves group exclusivity")
  radioDefaultsForm:reset()
  assert(not firstDefaultRadio.checked and secondDefaultRadio.checked,
    "form.reset resolves conflicting radio defaults in tree order")
  local typedControl = document:createElement("input")
  assert(typedControl.type == "text", "input type defaults to text")
  typedControl.type = "email"
  assert(typedControl.type == "email" and typedControl:getAttribute("type") == "email",
    "Element.type reflects the type attribute")
  local maxLengthControl = document:createElement("input")
  maxLengthControl:setAttribute("maxlength", "3")
  maxLengthControl.value = "ready"
  assert(maxLengthControl.maxLength == 3 and maxLengthControl:checkValidity(),
    "script-set values above Element.maxLength remain valid")
  maxLengthControl.value = "Ada"
  assert(maxLengthControl:checkValidity(), "a value within Element.maxLength is valid")
  local maxLengthWriteOk = pcall(function() maxLengthControl.maxLength = 2 end)
  assert(not maxLengthWriteOk, "Element.maxLength is read-only")
  local placeholderInput = document:createElement("input")
  local placeholderTextarea = document:createElement("textarea")
  assert(placeholderInput.placeholder == "" and placeholderTextarea.placeholder == "",
    "form control placeholders default to an empty string")
  placeholderInput.placeholder = "Search"
  placeholderTextarea.placeholder = "Write a note"
  assert(placeholderInput.placeholder == "Search" and placeholderInput:getAttribute("placeholder") == "Search"
    and placeholderTextarea.placeholder == "Write a note"
    and placeholderTextarea:getAttribute("placeholder") == "Write a note",
    "Element.placeholder reflects the attribute on input and textarea controls")
  local hiddenControl = document:createElement("div")
  assert(not hiddenControl.hidden and not hiddenControl:hasAttribute("hidden"),
    "Element.hidden defaults to false when the attribute is absent")
  hiddenControl.hidden = true
  assert(hiddenControl.hidden and hiddenControl:hasAttribute("hidden") and hiddenControl:getAttribute("hidden") == "",
    "setting Element.hidden adds the boolean attribute")
  hiddenControl.hidden = false
  assert(not hiddenControl.hidden and not hiddenControl:hasAttribute("hidden"),
    "clearing Element.hidden removes the boolean attribute")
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
  local commentParent = document:createElement("div")
  local comment = document:createComment("oculto")
  commentParent:appendChild(comment)
  commentParent:appendChild(document:createTextNode("visible"))
  assert(comment.textContent == "oculto")
  assert(commentParent.textContent == "visible")
  assert(document.children[1] == document.documentElement)
  button.textContent = "Listo"
  button.classList:add("active", "ready")
  assert(button.classList:replace("active", "selected"))
  assert(not button.classList:contains("active") and button.classList:contains("selected"))
  assert(not button.classList:replace("missing", "unused"))
  button.classList:add("existing")
  assert(button.classList:replace("selected", "existing"))
  assert(button.classList.value == "ready existing" and button.classList.length == 2,
    "replace avoids duplicating an existing token")
  local toggleProbe = document:createElement("div")
  assert(toggleProbe.classList:toggle("on"))
  assert(not toggleProbe.classList:toggle("on"))
  assert(toggleProbe.classList:toggle("on", true))
  assert(not toggleProbe.classList:toggle("on", false))
  button.style.color = "red"
  button.style:setProperty("background-color", "blue", "important")
  assert(button.classList:contains("existing"))
  assert(button.style:getPropertyValue("color") == "red")
  assert(button.style:getPropertyValue("background-color") == "blue")
  assert(button.style:getPropertyPriority("background-color") == "important")
  assert(button.style:getPropertyPriority("color") == "" and button.style:getPropertyPriority("missing") == "")
  assert(button.style.length == 2 and button.style:item(0) == "color"
    and button.style:item(1) == "background-color" and button.style:item(2) == "")
  local adjacentHtml = document:createElement("div")
  adjacentHtml.id = "lua-adjacent-html-quota"
  document.body:appendChild(adjacentHtml)
  adjacentHtml:insertAdjacentHTML("afterbegin", "<b>inserted</b>")
  assert(adjacentHtml.firstChild.nodeName == "B" and adjacentHtml.firstChild.textContent == "inserted")

  local proxy = setmetatable({}, { __index = { answer = 42 } })
  assert(proxy.answer == 42)
  local orderMeta = { __lt = function(a, b) return a.value < b.value end }
  local orderA = setmetatable({ value = 1 }, orderMeta)
  local orderB = setmetatable({ value = 2 }, orderMeta)
  assert(orderA < orderB and orderA <= orderB and not (orderB < orderA))
  local domStringElement = document:createElement(setmetatable({}, { __tostring = function() return "aside" end }))
  assert(domStringElement.tagName == "aside")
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
  print("format", 7.0, setmetatable({}, { __tostring = function() return "custom tostring" end }))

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
  lastReleasedCode = ""
  window:addEventListener("keyup", function(event)
    lastReleasedKey = event.key
    lastReleasedCode = event.code
    event:preventDefault()
  end)
  task.spawn(function()
    button.textContent = "task-start"
    task.wait(5)
    button.textContent = "task-done"
  end)
`;

assert.equal(await runtime.execute(source, 'inline.lua'), true, errors.map((entry) => `${entry.source}: ${describeLuaError(entry.error)}`).join('\n'));
assert.equal(errors.length, 0, errors.map((e) => describeLuaError(e.error)).join('\n'));
assert.deepEqual(logs[0], { parts: ['format', '7.0', 'custom tostring'], level: 'log' });
assert.equal(await runtime.execute(`
  local recursive
  recursive = setmetatable({}, {
    __tostring = function()
      print(recursive)
      return "unreachable"
    end,
  })
  local ok, message = pcall(function() print(recursive) end)
  assert(not ok and string.find(tostring(message), "reentrancy limit exceeded", 1, true),
    "recursive __tostring → print calls fail with a protected reentrancy error")
`, 'host-to-vm-string-reentrancy.lua'), true);
assert.equal(errors.length, 0, errors.map((e) => describeLuaError(e.error)).join('\n'));
assert.equal(await runtime.execute('print("string-conversion-recovered")', 'host-to-vm-string-recovered.lua'), true,
  'a later Lua call still runs after recursive string conversion is rejected');
assert.deepEqual(logs.at(-1), { parts: ['string-conversion-recovered'], level: 'log' });
const originalParseFragment = domHooks.parseFragment;
let parseFragmentCalls = 0;
domHooks.parseFragment = (...args) => {
  parseFragmentCalls++;
  return originalParseFragment?.(...args) ?? null;
};
try {
  assert.equal(await runtime.execute(`
    local target = document:getElementById("lua-adjacent-html-quota")
    local beforeCount = #target.childNodes
    local ok = pcall(function()
      target:insertAdjacentHTML("beforeend", string.rep("x", 5 * 1024 * 1024 + 1))
    end)
    assert(not ok and #target.childNodes == beforeCount,
      "oversized HTML is rejected before parser calls or DOM mutation")
  `, 'lua-insert-adjacent-html-quota.lua'), true);
  assert.equal(parseFragmentCalls, 0, 'the over-limit Lua string never reaches the HTML fragment parser');
} finally {
  domHooks.parseFragment = originalParseFragment;
}
logs.length = 0;
assert.equal(button.textContent, 'Listo');
assert.equal(button.classList.value, 'ready existing');
assert.equal(button.style.getPropertyValue('color'), 'red');

const runtimeInternals = runtime as any;
assert.equal(await runtime.execute(`
  local element = document:createElement("aside")
  element.id = "temporary"
  document.body:appendChild(element)
  __host_handle_gc_first = document:getElementById("temporary")
  __host_handle_gc_second = document:querySelector("#temporary")
  assert(__host_handle_gc_first == __host_handle_gc_second,
    "different host API paths return the same canonical DOM userdata")
`, 'gc-host-handle-aliases.lua'), true);
const gcTestHandleId = [...runtimeInternals.objectsByHandle.entries()]
  .find(([, value]: [number, any]) => value.id === 'temporary')?.[0];
assert.notEqual(gcTestHandleId, undefined, 'Lua userdata keeps its opaque host handle alive');
assert.equal(runtimeInternals.objectHandleReferences.get(gcTestHandleId), 1,
  'canonical Lua aliases share one retained userdata handle');
assert.equal(await runtime.execute('__host_handle_gc_first = nil', 'gc-host-handle-first-release.lua'), true);
runtimeInternals.module._aurora_lua_force_gc(runtimeInternals.state);
assert.equal(runtimeInternals.objectsByHandle.has(gcTestHandleId), true,
  'collecting with another Lua alias alive does not release its host handle');
assert.equal(await runtime.execute('assert(__host_handle_gc_second.id == "temporary")', 'gc-host-handle-live-alias.lua'), true);
assert.equal(await runtime.execute('__host_handle_gc_second = nil', 'gc-host-handle-last-release.lua'), true);
const pendingFinalizerSteps = runtimeInternals.module._aurora_lua_begin_handle_gc_window(
  runtimeInternals.state, gcTestHandleId,
);
assert.ok(pendingFinalizerSteps > 0, 'host-only incremental GC hook reaches the weak-cache/finalizer boundary');
assert.equal(runtimeInternals.objectsByHandle.has(gcTestHandleId), true,
  'clearing the weak cache does not release a handle before its finalizer runs');
assert.equal(runtimeInternals.objectHandleReferences.get(gcTestHandleId), 1,
  'the old userdata remains counted while its finalizer is pending');
assert.equal(await runtime.execute(`
  __host_handle_gc_rewrapped = document:getElementById("temporary")
  assert(__host_handle_gc_rewrapped == document:querySelector("#temporary"))
  assert(__host_handle_gc_rewrapped.id == "temporary")
`, 'gc-host-handle-rewrap.lua'), true);
const gcRewrappedHandleId = [...runtimeInternals.objectsByHandle.entries()]
  .find(([, value]: [number, any]) => value.id === 'temporary')?.[0];
assert.equal(gcRewrappedHandleId, gcTestHandleId,
  'a new userdata retains the same handle while the former userdata is pending finalization');
assert.equal(runtimeInternals.objectHandleReferences.get(gcTestHandleId), 2,
  'old and new userdatas are both counted before the old finalizer runs');
assert.equal(runtimeInternals.module._aurora_lua_finish_handle_gc_window(runtimeInternals.state), 0);
assert.equal(runtimeInternals.objectsByHandle.has(gcTestHandleId), true,
  'the old userdata finalizer does not release the newly wrapped live host object');
assert.equal(runtimeInternals.objectHandleReferences.get(gcTestHandleId), 1,
  'the delayed finalizer decrements only its own userdata reference');
assert.equal(await runtime.execute('assert(__host_handle_gc_rewrapped.id == "temporary")', 'gc-host-handle-after-finalizer.lua'), true);
assert.equal(await runtime.execute('__host_handle_gc_rewrapped = nil', 'gc-host-handle-final-release.lua'), true);
runtimeInternals.module._aurora_lua_force_gc(runtimeInternals.state);
assert.equal(runtimeInternals.objectsByHandle.has(gcTestHandleId), false, 'forced Lua GC releases unreachable host handles');
assert.equal(runtimeInternals.objectHandleReferences.has(gcTestHandleId), false,
  'finalized userdata removes its handle reference count');
assert.equal(await runtime.execute(`
  __host_handle_gc_rewrapped = document:getElementById("temporary")
  assert(__host_handle_gc_rewrapped.id == "temporary")
`, 'gc-host-handle-new-id.lua'), true);
const gcFreshHandleId = [...runtimeInternals.objectsByHandle.entries()]
  .find(([, value]: [number, any]) => value.id === 'temporary')?.[0];
assert.notEqual(gcFreshHandleId, undefined);
assert.notEqual(gcFreshHandleId, gcTestHandleId,
  'a live host node receives a fresh handle after all former userdata are finalized');
assert.equal(runtimeInternals.objectHandleReferences.get(gcFreshHandleId), 1);

const click1 = new EngineEvent('click', { cancelable: true });
dispatchEvent(button, click1);
assert.equal(click1.defaultPrevented, true);
assert.equal(button.textContent, 'clicked');
const click2 = new EngineEvent('click', { cancelable: true });
dispatchEvent(button, click2);
assert.equal(button.textContent, 'clicked');

assert.equal(await runtime.execute(`
  local defaultEvent = Event("custom")
  assert(defaultEvent.type == "custom" and not defaultEvent.bubbles and not defaultEvent.cancelable)
  assert(defaultEvent.key == "" and defaultEvent.code == "" and not defaultEvent["repeat"]
    and not defaultEvent.altKey and not defaultEvent.ctrlKey and not defaultEvent.shiftKey and not defaultEvent.metaKey)
  assert(defaultEvent.target == nil and defaultEvent.currentTarget == nil)
  local defaultKeyboard = KeyboardEvent("keydown")
  assert(not defaultKeyboard.bubbles and not defaultKeyboard.cancelable and defaultKeyboard.key == ""
    and defaultKeyboard.code == "" and not defaultKeyboard["repeat"] and not defaultKeyboard.altKey)
  local defaultMouse = MouseEvent("click")
  assert(not defaultMouse.bubbles and not defaultMouse.cancelable and defaultMouse.clientX == 0
    and defaultMouse.clientY == 0 and defaultMouse.pageX == 0 and defaultMouse.pageY == 0
    and defaultMouse.button == 0 and defaultMouse.buttons == 0 and defaultMouse.detail == 0
    and defaultMouse.relatedTarget == nil)
  local defaultWheel = WheelEvent("wheel")
  assert(not defaultWheel.bubbles and not defaultWheel.cancelable and defaultWheel.deltaX == 0
    and defaultWheel.deltaY == 0 and defaultWheel.deltaMode == 0)
  local defaultInput = InputEvent("input")
  assert(not defaultInput.bubbles and not defaultInput.cancelable and defaultInput.data == nil
    and defaultInput.inputType == "")
  local keyboard = KeyboardEvent("lua-keyboard", {
    bubbles = true, cancelable = true, key = "A", code = "KeyA", ["repeat"] = true,
    altKey = true, ctrlKey = true, shiftKey = true, metaKey = true,
  })
  assert(keyboard.bubbles and keyboard.cancelable and keyboard.key == "A" and keyboard.code == "KeyA"
    and keyboard["repeat"] and keyboard.altKey and keyboard.ctrlKey and keyboard.shiftKey and keyboard.metaKey)
  local keyboardSeen = false
  local keyboardTarget = document:createElement("button")
  keyboardTarget:addEventListener("lua-keyboard", function(event)
    keyboardSeen = event.target == keyboardTarget and event.currentTarget == keyboardTarget
      and event.eventPhase == 2 and event.key == "A" and event.code == "KeyA"
      and event["repeat"] and event.altKey and event.ctrlKey and event.shiftKey and event.metaKey
    event:preventDefault()
  end, { once = true })
  assert(keyboardTarget:dispatchEvent(keyboard) == false and keyboardSeen and keyboard.defaultPrevented)
  assert(keyboard.target == keyboardTarget and keyboard.currentTarget == nil and keyboard.eventPhase == 0)
  local mouseRelatedTarget = document:createElement("span")
  local mouse = MouseEvent("lua-mouse", {
    bubbles = true, cancelable = true, clientX = 10, clientY = 20, pageX = 110, pageY = 220,
    button = 1, buttons = 3, detail = 2, relatedTarget = mouseRelatedTarget,
    altKey = true, ctrlKey = true, shiftKey = true, metaKey = true,
  })
  assert(mouse.bubbles and mouse.cancelable and mouse.clientX == 10 and mouse.clientY == 20
    and mouse.pageX == 110 and mouse.pageY == 220 and mouse.button == 1 and mouse.buttons == 3
    and mouse.detail == 2 and mouse.relatedTarget == mouseRelatedTarget
    and mouse.altKey and mouse.ctrlKey and mouse.shiftKey and mouse.metaKey)
  local mouseTarget = document:createElement("div")
  local mouseSeen = false
  mouseTarget:addEventListener("lua-mouse", function(event)
    mouseSeen = event.clientX == 10 and event.clientY == 20 and event.pageX == 110 and event.pageY == 220
      and event.button == 1 and event.buttons == 3 and event.detail == 2
      and event.relatedTarget == mouseRelatedTarget
      and event.altKey and event.ctrlKey and event.shiftKey and event.metaKey
    event:preventDefault()
  end, { once = true })
  assert(mouseTarget:dispatchEvent(mouse) == false and mouseSeen and mouse.defaultPrevented)
  local wheel = WheelEvent("lua-wheel", {
    bubbles = true, cancelable = true, clientX = 10, clientY = 20, pageX = 110, pageY = 220,
    deltaX = -1.5, deltaY = 4.25, deltaMode = 2,
  })
  assert(wheel.bubbles and wheel.cancelable and wheel.clientX == 10 and wheel.clientY == 20
    and wheel.pageX == 110 and wheel.pageY == 220 and wheel.deltaX == -1.5 and wheel.deltaY == 4.25
    and wheel.deltaMode == 2)
  local wheelTarget = document:createElement("div")
  local wheelSeen = false
  wheelTarget:addEventListener("lua-wheel", function(event)
    wheelSeen = event.deltaX == -1.5 and event.deltaY == 4.25 and event.deltaMode == 2
      and event.target == wheelTarget and event.currentTarget == wheelTarget
    event:preventDefault()
  end, { once = true })
  assert(wheelTarget:dispatchEvent(wheel) == false and wheelSeen and wheel.defaultPrevented)
  local inputEvent = InputEvent("lua-input", {
    bubbles = true, cancelable = true, data = "typed", inputType = "insertText",
  })
  assert(inputEvent.bubbles and inputEvent.cancelable and inputEvent.data == "typed"
    and inputEvent.inputType == "insertText")
  local inputTarget = document:createElement("input")
  local inputSeen = false
  inputTarget:addEventListener("lua-input", function(event)
    inputSeen = event.data == "typed" and event.inputType == "insertText"
      and event.target == inputTarget and event.currentTarget == inputTarget
  end, { once = true })
  assert(inputTarget:dispatchEvent(inputEvent) and inputSeen)
  historyState = { url = window.location.href, length = window.history.length }
  assert(navigator == window.navigator
    and navigator.userAgent == "AuroraEngine/1.0 (Motor de renderizado propio)"
    and navigator.language == "es" and navigator.languages[1] == "es"
    and navigator.platform == "AuroraSandbox",
    "Navigator is available as a global and a Window member")
  assert(navigator:sendBeacon("/metrics") == 0,
    "Navigator.sendBeacon is explicitly non-operational")
  local syntheticPopState = PopStateEvent("popstate", { state = "synthetic-state" })
  local syntheticPopStateSeen = false
  window:addEventListener("popstate", function(event)
    syntheticPopStateSeen = event.state == "synthetic-state" and not event.bubbles and not event.cancelable
  end, { once = true })
  assert(window:dispatchEvent(syntheticPopState) and syntheticPopStateSeen,
    "Lua PopStateEvent dispatch shares its state with the window listener")
  assert(PopStateEvent("popstate", { state = 42 }).state == 42
    and PopStateEvent("popstate", { state = false }).state == false,
    "Lua PopStateEvent preserves numeric and boolean state")
  local syntheticHashChange = HashChangeEvent("hashchange", {
    oldURL = "https://aurora.test/#old", newURL = "https://aurora.test/#new"
  })
  local syntheticHashChangeSeen = false
  window:addEventListener("hashchange", function(event)
    syntheticHashChangeSeen = event.oldURL == "https://aurora.test/#old"
      and event.newURL == "https://aurora.test/#new"
      and not event.bubbles and not event.cancelable
  end, { once = true })
  assert(window:dispatchEvent(syntheticHashChange) and syntheticHashChangeSeen,
    "Lua HashChangeEvent dispatch shares URL fields with window listeners")
  local history = window.history
  local initialHistoryLength = history.length
  history:pushState("first", "title", "/app/history-first")
  assert(history.length == initialHistoryLength + 1 and history.state == "first"
    and window.location.pathname == "/app/history-first",
    "History.pushState records same-origin URL and textual state")
  history:replaceState(12.5, "title")
  assert(history.state == 12.5, "History.state preserves finite numbers")
  history:replaceState(false, "title")
  assert(history.state == false, "History.state preserves booleans")
  history:replaceState("first", "title")
  history:replaceState("replacement", "title", "?mode=updated")
  assert(history.length == initialHistoryLength + 1 and history.state == "replacement"
    and window.location.search == "?mode=updated",
    "History.replaceState updates the active entry without growing the stack")
  history:pushState("second", "title", "#entry-two")
  assert(history.length == initialHistoryLength + 2 and history.state == "second"
    and window.location.hash == "#entry-two",
    "History.pushState resolves relative fragments")
  history:back()
  assert(history.state == "replacement" and window.location.search == "?mode=updated",
    "History.back traverses to the previous entry")
  history:forward()
  assert(history.state == "second" and window.location.hash == "#entry-two",
    "History.forward restores the next entry")
  history:go(-2)
  assert(history.state == nil and window.location.href == historyState.url,
    "History.go changes the current entry and restores its state")
  local beforeRejectedHistoryCall = history.length
  local crossOriginHistoryOK = pcall(function()
    history:pushState("blocked", "title", "https://other.aurora.test/blocked")
  end)
  local oversizedHistoryStateOK = pcall(function()
    history:pushState(string.rep("x", 65537), "title")
  end)
  assert(not crossOriginHistoryOK and not oversizedHistoryStateOK and history.length == beforeRejectedHistoryCall,
    "History rejects cross-origin URLs and over-quota state without mutation")
  for index = 1, 63 do history:pushState(tostring(index), "title", "#entry-" .. index) end
  local historyOverflowOK = pcall(function() history:pushState("overflow", "title") end)
  assert(history.length == 64 and historyOverflowOK and history.state == "overflow",
    "History bounds session entries by dropping the oldest entry")
  history:go(-63)
  history:replaceState(nil, "title", historyState.url)
  history:go(0)
  assert(history.length == 64 and history.state == nil,
    "History.go(0) preserves the current entry and session stack")
  mediaQueryState = {
    list = window:matchMedia("(min-width: 700px)"),
    changes = 0,
    onchange = 0,
  }
  assert(mediaQueryState.list.media == "(min-width: 700px)" and mediaQueryState.list.matches,
    "matchMedia returns a MediaQueryList with the current live match")
  mediaQueryState.listener = function(event)
    mediaQueryState.changes = mediaQueryState.changes + 1
    assert(event.type == "change" and event.media == mediaQueryState.list.media and
      not event.matches and not event.bubbles and not event.cancelable and
      event.target == mediaQueryState.list and event.currentTarget == mediaQueryState.list and
      event.eventPhase == 2,
      "MediaQueryList change events carry readonly data and target identity")
  end
  mediaQueryState.list:addEventListener("change", mediaQueryState.listener)
  mediaQueryState.list.onchange = function(event)
    mediaQueryState.onchange = mediaQueryState.onchange + 1
    assert(event.matches == false and event.target == mediaQueryState.list)
  end
  local parent = document:createElement("div")
  local target = document:createElement("button")
  parent:appendChild(target)
  local targetSawEvent, parentSawBubble = false, false
  local savedComposedPath
  parent:addEventListener("lua-event", function(event)
    local path = event:composedPath()
    parentSawBubble = event.target == target and event.currentTarget == parent and event.eventPhase == 3 and
      #path == 2 and path[1] == target and path[2] == parent
  end)
  target:addEventListener("lua-event", function(event)
    local path = event:composedPath()
    savedComposedPath = path
    targetSawEvent = event.target == target and event.srcElement == target and
      event.currentTarget == target and event.eventPhase == 2 and
      #path == 2 and path[1] == target and path[2] == parent
    event:preventDefault()
  end)
  local domEvent = Event("lua-event", { bubbles = true, cancelable = true })
  assert(domEvent.srcElement == nil, "srcElement aliases the unset target before dispatch")
  assert(target:dispatchEvent(domEvent) == false)
  assert(targetSawEvent and parentSawBubble and domEvent.defaultPrevented)
  assert(domEvent.target == target and domEvent.srcElement == target and
    domEvent.currentTarget == nil and domEvent.eventPhase == 0)
  parent:removeChild(target)
  assert(#savedComposedPath == 2 and savedComposedPath[1] == target and savedComposedPath[2] == parent,
    "the returned composedPath list is a stable snapshot after tree changes")

  local pathOverflowSeen = false
  composedPathOverflowTarget:addEventListener("path-overflow", function(event)
    local ok, reason = pcall(function() event:composedPath() end)
    pathOverflowSeen = not ok and string.find(reason, "4096-node limit", 1, true) ~= nil
  end)
  composedPathOverflowTarget:dispatchEvent(Event("path-overflow"))
  assert(pathOverflowSeen, "composedPath fails before materializing more than 4096 targets")

  local nestedTarget = document:createElement("div")
  local nestedDepth, depthLimitObserved = 0, false
  nestedTarget:addEventListener("nested-lua-event", function()
    nestedDepth = nestedDepth + 1
    if nestedDepth < 40 and not nestedTarget:dispatchEvent(Event("nested-lua-event", { cancelable = true })) then
      depthLimitObserved = true
    end
    nestedDepth = nestedDepth - 1
  end)
  assert(nestedTarget:dispatchEvent(Event("nested-lua-event", { cancelable = true })))
  assert(depthLimitObserved, "the 32-level synchronous dispatch cap rejects deeper reentry")

`, 'lua-event-constructor-dispatch.lua'), true, errors.map((e) => JSON.stringify({ source: (e as any).source, message: (e as any).error?.message, stack: (e as any).error?.stack })).join('\n'));
assert.equal(reloadCount, 1, 'History.go(0) reloads without changing the session stack');
assert.equal(errors.length, 1, 'synchronous dispatch overflow reports once and cancels the nested event');
assert.match(String((errors[0] as any).error?.message), /depth exceeded \(32\)/);
errors.length = 0;
engine.viewport.width = 600;
runtime.fireMediaQueryChanges();
assert.equal(await runtime.execute(`
  assert(mediaQueryState.changes == 1 and mediaQueryState.onchange == 1 and not mediaQueryState.list.matches,
    "viewport changes notify change listeners and onchange once")
`, 'media-query-change.lua'), true, errors.map((e) => String((e.error as Error)?.message ?? e.error)).join('\n'));
assert.equal((runtime as any).activeMediaQueryLists.size, 1,
  'a MediaQueryList stays tracked while it has listeners');
assert.equal(await runtime.execute(`
  mediaQueryState.list:removeEventListener("change", mediaQueryState.listener)
  mediaQueryState.list.onchange = nil
`, 'media-query-listener-cleanup.lua'), true);
assert.equal((runtime as any).activeMediaQueryLists.size, 0,
  'removing the last listener stops tracking the MediaQueryList');
engine.viewport.width = 800;
runtime.fireMediaQueryChanges();
assert.equal(await runtime.execute(`
  assert(mediaQueryState.list.matches and mediaQueryState.changes == 1 and mediaQueryState.onchange == 1,
    "matches stays live without callbacks after listeners are removed")
`, 'media-query-live-match.lua'), true);
assert.equal(errors.length, 0, errors.map((e) => describeLuaError(e.error)).join('\n'));
let quickJsWindowDispatches = 0;
engine.scriptRuntime = {
  fireWindowEvent(event: EngineEvent) {
    quickJsWindowDispatches++;
    assert.equal(event.target, runtime.windowFacade, 'Lua window dispatch targets the shared Window facade before QuickJS listeners');
    assert.deepEqual(event.composedPath(), [runtime.windowFacade], 'window composedPath contains the Window target');
    event.preventDefault();
  },
};
assert.equal(quickJsWindowDispatches, 0);
assert.equal(await runtime.execute(`
  local crossRuntime = Event("lua-window", { cancelable = true })
  local windowSawEvent = false
  window:addEventListener("lua-window", function(event)
    windowSawEvent = event.target == window and event.srcElement == window and
      event.currentTarget == window and event.eventPhase == 2
    assert(event.defaultPrevented, "QuickJS cancellation is visible to Lua")
    local path = event:composedPath()
    assert(#path == 1 and path[1] == window, "Window composedPath contains its EventTarget")
  end)
  assert(window:dispatchEvent(crossRuntime) == false)
  assert(windowSawEvent and crossRuntime.target == window and crossRuntime.srcElement == window and
    crossRuntime.currentTarget == nil and crossRuntime.eventPhase == 0)
`, 'lua-window-dispatch-cross-runtime.lua'), true, errors.map((e) => String((e as Error)?.message ?? e)).join('\n'));
assert.equal(quickJsWindowDispatches, 1, 'Lua window dispatch forwards the same EngineEvent to QuickJS');
delete engine.scriptRuntime;

assert.equal(await runtime.execute(`
  local originalParent = document:createElement("div")
  local replacementParent = document:createElement("div")
  local pathTarget = document:createElement("button")
  document.body:append(originalParent, replacementParent)
  originalParent:appendChild(pathTarget)
  local eventOrder = {}
  local originalPathSeen = false
  window:addEventListener("shared-window-path", function(event)
    table.insert(eventOrder, "window-capture")
    local path = event:composedPath()
    originalPathSeen = path[1] == pathTarget and path[2] == originalParent and path[#path] == window
    replacementParent:appendChild(pathTarget)
  end, true)
  document:addEventListener("shared-window-path", function() table.insert(eventOrder, "document-capture") end, true)
  originalParent:addEventListener("shared-window-path", function() table.insert(eventOrder, "parent-capture") end, true)
  pathTarget:addEventListener("shared-window-path", function(event)
    table.insert(eventOrder, "target-capture")
    assert(event.eventPhase == 2 and event.currentTarget == pathTarget)
  end, true)
  pathTarget:addEventListener("shared-window-path", function() table.insert(eventOrder, "target-bubble") end)
  originalParent:addEventListener("shared-window-path", function() table.insert(eventOrder, "parent-bubble") end)
  document:addEventListener("shared-window-path", function() table.insert(eventOrder, "document-bubble") end)
  window:addEventListener("shared-window-path", function(event)
    table.insert(eventOrder, "window-bubble")
    local path = event:composedPath()
    assert(event.eventPhase == 3 and path[2] == originalParent and path[#path] == window)
  end)
  assert(pathTarget:dispatchEvent(Event("shared-window-path", { bubbles = true })))
  assert(table.concat(eventOrder, "|") == "window-capture|document-capture|parent-capture|target-capture|target-bubble|parent-bubble|document-bubble|window-bubble"
    and originalPathSeen, "Window participates in capture/bubble and the route stays stable during reparenting")

  local nonBubblingCapture, nonBubblingBubble = 0, 0
  window:addEventListener("window-capture-only", function(event)
    nonBubblingCapture = nonBubblingCapture + 1
    assert(event.eventPhase == 1 and event.currentTarget == window)
  end, true)
  window:addEventListener("window-capture-only", function() nonBubblingBubble = nonBubblingBubble + 1 end)
  assert(pathTarget:dispatchEvent(Event("window-capture-only", { bubbles = false }))
    and nonBubblingCapture == 1 and nonBubblingBubble == 0,
    "non-bubbling connected events still pass Window capture but skip Window bubbling")

  local reachedTargetAfterWindowStop = false
  window:addEventListener("window-stop-before-target", function(event) event:stopPropagation() end, true)
  document.body:addEventListener("window-stop-before-target", function() reachedTargetAfterWindowStop = true end)
  assert(document.body:dispatchEvent(Event("window-stop-before-target", { bubbles = true }))
    and not reachedTargetAfterWindowStop,
    "stopPropagation during Window capture prevents the target")

  local detached = document:createElement("i")
  local detachedPathEndsAtNode = false
  detached:addEventListener("shared-window-path", function(event)
    local path = event:composedPath()
    detachedPathEndsAtNode = #path == 1 and path[1] == detached
  end)
  assert(detached:dispatchEvent(Event("shared-window-path", { bubbles = true })) and detachedPathEndsAtNode,
    "detached nodes do not propagate to Window")

  local fragment = document:createDocumentFragment()
  local fragmentChild = document:createElement("span")
  fragment:appendChild(fragmentChild)
  local fragmentPathEndsAtRoot = false
  fragmentChild:addEventListener("fragment-path", function(event)
    local path = event:composedPath()
    fragmentPathEndsAtRoot = path[#path] == fragment
  end)
  assert(fragmentChild:dispatchEvent(Event("fragment-path", { bubbles = true })) and fragmentPathEndsAtRoot,
    "DocumentFragment event paths stop at their fragment root")
`, 'shared-window-event-path.lua'), true, errors.map((e) => String((e as Error)?.message ?? e)).join('\n'));
assert.equal(errors.length, 0, errors.map((e) => String((e.error as Error)?.message ?? e.error)).join('\n'));

runtime.dispatchWindowEvent(new EngineEvent('resize'));
const keyup = new EngineEvent('keyup', { key: '5', code: 'Digit5', cancelable: true });
runtime.dispatchWindowEvent(keyup);
assert.equal(keyup.defaultPrevented, true, 'Lua window keyup listeners can cancel keyboard defaults');
assert.equal(await runtime.execute('assert(lastReleasedKey == "5" and lastReleasedCode == "Digit5")', 'keyup-window-listener.lua'), true);
assert.equal(errors.length, 0, errors.map((e) => describeLuaError(e.error)).join('\n'));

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
assert.equal(await runtime.execute('task.await({})', 'await-outside-task.lua'), false);
assert.match(String(errors.at(-1)?.error), /task\.spawn/i, 'task.await is restricted to task.spawn coroutines');
errors.length = 0;

assert.equal(runtimeInternals.tasks.size, 0, 'a completed task releases its active-task slot');
assert.equal(await runtime.execute('task.spawn(function() task_completed = true end)', 'task-completion-slot.lua'), true);
assert.equal(runtimeInternals.tasks.size, 1);
runNextTimer();
assert.equal(runtimeInternals.tasks.size, 0, 'a task that completes on its first resume releases its slot');
assert.equal(await runtime.execute('assert(task_completed)', 'task-completion-slot-check.lua'), true);

const activeTaskLimit = 128;
assert.equal(await runtime.execute(`
  task_limit_handles = {}
  for index = 1, ${activeTaskLimit} do
    task_limit_handles[index] = task.spawn(function() task.wait(60000) end)
  end
`, 'task-active-limit.lua'), true);
assert.equal(runtimeInternals.tasks.size, activeTaskLimit, 'task.spawn accepts up to 128 active tasks');
for (let index = 0; index < activeTaskLimit; index++) runNextTimer();
assert.equal(runtimeInternals.tasks.size, activeTaskLimit, 'suspended tasks remain active for quota accounting');
assert.equal(timers.size, activeTaskLimit, 'each suspended task has one scheduled resume');
const functionTokensAtLimit = runtimeInternals.functionTokens.size;
assert.equal(await runtime.execute(`
  local ok, reason = pcall(function() task.spawn(function() end) end)
  task_limit_rejected = not ok and string.find(tostring(reason), "128 active tasks", 1, true) ~= nil
`, 'task-active-limit-rejected.lua'), true);
assert.equal(await runtime.execute('assert(task_limit_rejected)', 'task-active-limit-rejected-check.lua'), true);
assert.equal(runtimeInternals.tasks.size, activeTaskLimit, 'a rejected spawn does not create a task record');
assert.equal(timers.size, activeTaskLimit, 'a rejected spawn does not create a host timer');
assert.equal(runtimeInternals.functionTokens.size, functionTokensAtLimit,
  'a rejected spawn does not retain a callback reference');

assert.equal(await runtime.execute(`
  assert(task.cancel(task_limit_handles[1]))
  task_limit_handles[1] = nil
  task_limit_replacement = task.spawn(function() task.wait(60000) end)
`, 'task-active-limit-reuse.lua'), true);
assert.equal(runtimeInternals.tasks.size, activeTaskLimit, 'cancellation frees a slot for another task');
assert.equal(timers.size, activeTaskLimit, 'the replacement task has exactly one scheduled resume');
assert.equal(await runtime.execute(`
  for index = 2, ${activeTaskLimit} do
    assert(task.cancel(task_limit_handles[index]))
    task_limit_handles[index] = nil
  end
  assert(task.cancel(task_limit_replacement))
  task_limit_replacement = nil
`, 'task-active-limit-cleanup.lua'), true);
assert.equal(runtimeInternals.tasks.size, 0, 'cancellation releases every active-task slot');
assert.equal(timers.size, 0, 'cancellation clears every pending task timer');

const functionTokensBeforeFailedSetup = runtimeInternals.functionTokens.size;
const originalScheduleTimeout = engine.scheduleTimeout;
try {
  engine.scheduleTimeout = () => { throw new Error('simulated task timer setup failure'); };
  assert.equal(await runtime.execute(`
    local ok, reason = pcall(function() task.spawn(function() end) end)
    task_setup_failed = not ok and string.find(tostring(reason), "simulated task timer setup failure", 1, true) ~= nil
  `, 'task-setup-failure.lua'), true);
} finally {
  engine.scheduleTimeout = originalScheduleTimeout;
}
assert.equal(await runtime.execute('assert(task_setup_failed)', 'task-setup-failure-check.lua'), true);
assert.equal(runtimeInternals.tasks.size, 0, 'failed task setup rolls back its task record');
assert.equal(timers.size, 0, 'failed task setup leaves no host timer');
assert.equal(runtimeInternals.functionTokens.size, functionTokensBeforeFailedSetup,
  'failed task setup releases its retained callback reference');
assert.equal(await runtime.execute('assert(2 + 2 == 4)', 'task-setup-stack-check.lua'), true,
  'failed task setup restores the Lua stack for later scripts');

const functionTokensBeforeFailedResume = runtimeInternals.functionTokens.size;
assert.equal(await runtime.execute('task.spawn(function() task.wait(10) end)', 'task-resume-setup.lua'), true);
try {
  engine.scheduleTimeout = () => { throw new Error('simulated task resume timer failure'); };
  runNextTimer();
} finally {
  engine.scheduleTimeout = originalScheduleTimeout;
}
assert.equal(runtimeInternals.tasks.size, 0, 'a failed wait reschedule releases its active-task slot');
assert.equal(timers.size, 0, 'a failed wait reschedule leaves no host timer');
assert.equal(runtimeInternals.functionTokens.size, functionTokensBeforeFailedResume,
  'a failed wait reschedule releases the callback reference');
assert.match(String(errors.at(-1)?.error), /simulated task resume timer failure/);
assert.equal(errors.at(-1)?.source, 'lua:task');
errors.length = 0;

const fetchBeforeFailedResume = globalThis.fetch;
const enqueueBeforeFailedFetchResume = engine.enqueuePlatformMicrotask;
const functionTokensBeforeFailedFetchResume = runtimeInternals.functionTokens.size;
let resolveFetchBeforeFailedResume: ((response: Response) => void) | null = null;
globalThis.fetch = (() => new Promise<Response>((resolve) => { resolveFetchBeforeFailedResume = resolve; })) as typeof fetch;
assert.equal(await runtime.execute(
  'task.spawn(function() task.await(fetch("/resume-schedule-failure")) end)',
  'task-fetch-resume-setup.lua',
), true);
runNextTimer();
assert.equal(runtimeInternals.tasks.size, 1, 'a task awaiting fetch remains active for quota accounting');
try {
  engine.enqueuePlatformMicrotask = () => { throw new Error('simulated fetch resume microtask scheduling failure'); };
  resolveFetchBeforeFailedResume?.({
    status: 200, ok: true, url: 'https://aurora.test/resume-schedule-failure', body: null,
    statusText: 'OK', headers: new Headers(), arrayBuffer: async () => new TextEncoder().encode('ok').buffer,
  } as Response);
  for (let turn = 0; turn < 8; turn++) await Promise.resolve();
} finally {
  engine.scheduleTimeout = originalScheduleTimeout;
  if (enqueueBeforeFailedFetchResume === undefined) delete engine.enqueuePlatformMicrotask;
  else engine.enqueuePlatformMicrotask = enqueueBeforeFailedFetchResume;
  globalThis.fetch = fetchBeforeFailedResume;
}
assert.equal(runtimeInternals.tasks.size, 0, 'a failed fetch microtask enqueue releases its active-task slot');
assert.equal(timers.size, 0, 'a failed fetch microtask enqueue leaves no host timer');
assert.equal(runtimeInternals.functionTokens.size, functionTokensBeforeFailedFetchResume,
  'a failed fetch microtask enqueue releases the callback reference');
assert.match(String(errors.at(-1)?.error), /simulated fetch resume microtask scheduling failure/);
assert.equal(errors.at(-1)?.source, 'lua:task');
errors.length = 0;

const originalFetch = globalThis.fetch;
const hostFetchCalls: Array<{ url: string; init: RequestInit }> = [];
let resolveFetch: ((response: Response) => void) | null = null;
globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  hostFetchCalls.push({ url: String(input), init: init ?? {} });
  return new Promise<Response>((resolve) => { resolveFetch = resolve; });
}) as typeof fetch;
const outsideTaskFetchCount = hostFetchCalls.length;
assert.equal(await runtime.execute('fetch("/outside")', 'fetch-outside-task.lua'), false);
assert.equal(hostFetchCalls.length, outsideTaskFetchCount, 'fetch outside task.spawn is rejected before opening a request');
assert.match(String(errors.at(-1)?.error), /task\.spawn/i);
errors.length = 0;
assert.equal(await runtime.execute(`
  task.spawn(function()
    local response = task.await(fetch("/api/data", {
      method = "GET",
      headers = {{"accept", "text/plain"}}
    }))
    assert(response.status == 201 and response.ok)
    assert(response.url == "https://aurora.test/final")
    assert(not response.bodyUsed)
    assert(response:text() == "server says hi")
    assert(response.bodyUsed)
    assert(not pcall(function() response:text() end))
  end)
`, 'fetch-await.lua'), true);
runNextTimer();
assert.deepEqual(hostFetchCalls[0], {
  url: 'https://aurora.test/api/data',
  init: {
    method: 'GET', headers: [['accept', 'text/plain']], body: undefined,
    mode: 'cors', credentials: 'omit', redirect: 'error', signal: hostFetchCalls[0]?.init.signal,
  },
});
assert.ok(hostFetchCalls[0]?.init.signal instanceof AbortSignal);
resolveFetch?.({
  status: 201, ok: true, url: 'https://aurora.test/final', body: null,
  statusText: 'OK', headers: new Headers(), arrayBuffer: async () => new TextEncoder().encode('server says hi').buffer,
} as Response);
for (let turn = 0; turn < 8; turn++) await Promise.resolve();
runNextTimer();
assert.equal(errors.length, 0, errors.map((e) => describeLuaError(e.error)).join('\n'));

const originalDocumentUrl = engine.currentUrl;
engine.currentUrl = 'https://virtual.test/page';
let blockedNetworkCalls = 0;
globalThis.fetch = (async () => {
  blockedNetworkCalls++;
  return { status: 200, ok: true, url: 'https://aurora.test/private', statusText: 'OK', headers: new Headers(), arrayBuffer: async () => new TextEncoder().encode('secret').buffer } as Response;
}) as typeof fetch;
assert.equal(await runtime.execute(`
  task.spawn(function()
    local ok, err = pcall(function() task.await(fetch("https://aurora.test/private")) end)
    assert(not ok and string.find(tostring(err), "cross-origin", 1, true))
  end)
`, 'fetch-virtual-origin-block.lua'), true);
runNextTimer();
runNextTimer();
assert.equal(blockedNetworkCalls, 0, 'host-origin URLs are blocked when cross-origin to the virtual document');
assert.equal(errors.length, 0, errors.map((e) => describeLuaError(e.error)).join('\n'));

let redirectBodyReads = 0;
const redirectFetchCalls: Array<{ url: string; redirect: RequestRedirect | undefined }> = [];
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  redirectFetchCalls.push({ url: String(input), redirect: init?.redirect });
  return {
    status: 200, ok: true, url: 'https://attacker.test/redirected', body: null,
    statusText: 'OK', headers: new Headers(), arrayBuffer: async () => { redirectBodyReads++; return new TextEncoder().encode('must not be exposed').buffer; },
  } as Response;
}) as typeof fetch;
assert.equal(await runtime.execute(`
  task.spawn(function()
    local ok, err = pcall(function() task.await(fetch("/redirect")) end)
    assert(not ok and string.find(tostring(err), "cross-origin", 1, true))
  end)
`, 'fetch-redirect-origin-block.lua'), true);
runNextTimer();
for (let turn = 0; turn < 8; turn++) await Promise.resolve();
runNextTimer();
assert.equal(redirectBodyReads, 0, 'redirected cross-origin bodies are rejected before reading');
assert.equal(redirectFetchCalls[0]?.redirect, 'error', 'host fetch must reject redirects before following them');
assert.equal(errors.length, 0, errors.map((e) => describeLuaError(e.error)).join('\n'));

engine.currentUrl = 'about:blank';
const beforeOpaqueFetch = blockedNetworkCalls;
assert.equal(await runtime.execute(`
  task.spawn(function()
    local ok, err = pcall(function() task.await(fetch("https://aurora.test/private")) end)
    assert(not ok and string.find(tostring(err), "opaque", 1, true))
  end)
`, 'fetch-opaque-origin-block.lua'), true);
runNextTimer();
runNextTimer();
assert.equal(blockedNetworkCalls, beforeOpaqueFetch, 'opaque documents cannot initiate HTTP(S) requests');
globalThis.fetch = (async (input: RequestInfo | URL) => ({
  status: 200, ok: true, url: String(input), body: null, statusText: 'OK', headers: new Headers(), arrayBuffer: async () => new TextEncoder().encode('data is local').buffer,
}) as Response) as typeof fetch;
assert.equal(await runtime.execute(`
  task.spawn(function()
    local response = task.await(fetch("data:text/plain,local"))
    assert(response:text() == "data is local")
  end)
`, 'fetch-opaque-data-allowed.lua'), true);
runNextTimer();
for (let turn = 0; turn < 8; turn++) await Promise.resolve();
runNextTimer();
assert.equal(errors.length, 0, errors.map((e) => describeLuaError(e.error)).join('\n'));
engine.currentUrl = originalDocumentUrl;

let resolveJsonFetch: ((response: Response) => void) | null = null;
globalThis.fetch = (() => new Promise<Response>((resolve) => { resolveJsonFetch = resolve; })) as typeof fetch;
assert.equal(await runtime.execute(`
  task.spawn(function()
    local response = task.await(fetch("/json"))
    local data = response:json()
    assert(data.message == "hola" and data.count == 2 and data.ready)
    assert(data.optional == json.null)
    assert(data.items[1] == 3 and data.items[2] == json.null and data.items[3] == "fin")
    assert(data["nul\\0key"] == 7 and data["__proto__"] == "plain")
    assert(response.bodyUsed)
    assert(not pcall(function() response:text() end), "json() and text() share one body")
  end)
`, 'fetch-json.lua'), true);
runNextTimer();
resolveJsonFetch?.({
  status: 200, ok: true, url: 'https://aurora.test/json', body: null,
  statusText: 'OK', headers: new Headers(), arrayBuffer: async () => new TextEncoder().encode('{"message":"hola","count":2,"ready":true,"optional":null,"items":[3,null,"fin"],"nul\\u0000key":7,"__proto__":"plain"}').buffer,
} as Response);
for (let turn = 0; turn < 8; turn++) await Promise.resolve();
runNextTimer();
assert.equal(errors.length, 0, errors.map((e) => describeLuaError(e.error)).join('\n'));

globalThis.fetch = (async () => ({
  status: 200, ok: true, url: 'https://aurora.test/invalid-json', body: null,
  statusText: 'OK', headers: new Headers(), arrayBuffer: async () => new TextEncoder().encode('{invalid json').buffer,
}) as Response) as typeof fetch;
assert.equal(await runtime.execute(`
  task.spawn(function()
    local response = task.await(fetch("/invalid-json"))
    assert(not pcall(function() response:json() end))
    assert(response.bodyUsed, "JSON parse failures still consume the body")
    assert(not pcall(function() response:json() end))
  end)
`, 'fetch-invalid-json.lua'), true);
runNextTimer();
for (let turn = 0; turn < 8; turn++) await Promise.resolve();
runNextTimer();
assert.equal(errors.length, 0, errors.map((e) => describeLuaError(e.error)).join('\n'));

async function assertJsonLimitError(path: string, body: string, expectedMessage: string): Promise<void> {
  globalThis.fetch = (async () => ({
    status: 200, ok: true, url: `https://aurora.test/${path}`, body: null,
    statusText: 'OK', headers: new Headers(), arrayBuffer: async () => new TextEncoder().encode(body).buffer,
  }) as Response) as typeof fetch;
  assert.equal(await runtime.execute(`
    task.spawn(function()
      local response = task.await(fetch("/${path}"))
      local ok, err = pcall(function() response:json() end)
      assert(not ok and string.find(tostring(err), "${expectedMessage}", 1, true))
      assert(response.bodyUsed, "JSON limit errors still consume the body")
      local secondOk, secondErr = pcall(function() response:json() end)
      assert(not secondOk and string.find(tostring(secondErr), "already been consumed", 1, true))
    end)
  `, `${path}.lua`), true);
  runNextTimer();
  for (let turn = 0; turn < 8; turn++) await Promise.resolve();
  runNextTimer();
  assert.equal(errors.length, 0, errors.map((e) => describeLuaError(e.error)).join('\n'));
}

await assertJsonLimitError(
  'json-too-many-values',
  JSON.stringify(Array.from({ length: 32_769 }, (_, index) => index)),
  '32768-value limit',
);
await assertJsonLimitError(
  'json-too-deep',
  `${'['.repeat(65)}0${']'.repeat(65)}`,
  '64-level nesting limit',
);

globalThis.fetch = (async () => { throw new Error('offline for test'); }) as typeof fetch;
assert.equal(await runtime.execute('task.spawn(function() task.await(fetch("/offline")) end)', 'fetch-reject.lua'), true);
runNextTimer();
for (let turn = 0; turn < 8; turn++) await Promise.resolve();
runNextTimer();
assert.match(String(errors.at(-1)?.error), /offline for test/);
errors.length = 0;

let unawaitedSignal: AbortSignal | null = null;
globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
  unawaitedSignal = init?.signal ?? null;
  init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
})) as typeof fetch;
assert.equal(await runtime.execute('task.spawn(function() fetch("/unawaited") end)', 'fetch-unawaited.lua'), true);
runNextTimer();
assert.equal(unawaitedSignal?.aborted, true, 'a task that ends cancels its unconsumed requests');
for (let turn = 0; turn < 8; turn++) await Promise.resolve();
assert.equal(errors.length, 0, 'ending with an unawaited request does not report an abort error');

let cancelledSignal: AbortSignal | null = null;
globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
  cancelledSignal = init?.signal ?? null;
  init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
})) as typeof fetch;
assert.equal(await runtime.execute('cancelHandle = task.spawn(function() task.await(fetch("/cancel")) end)', 'fetch-cancel.lua'), true);
runNextTimer();
assert.equal(await runtime.execute('assert(task.cancel(cancelHandle))', 'cancel-task.lua'), true);
assert.equal(cancelledSignal?.aborted, true, 'task.cancel aborts its pending host request');
for (let turn = 0; turn < 8; turn++) await Promise.resolve();
assert.equal(errors.length, 0, 'cancelled fetch rejection is discarded with the task');

assert.equal(await runtime.execute(`
  selfCancelHandle = task.spawn(function()
    assert(task.cancel(coroutine.running()))
    selfCancelContinued = true
    task.wait(0)
    selfCancelAfterYield = true
  end)
`, 'fetch-self-cancel.lua'), true);
runNextTimer();
assert.equal(await runtime.execute(
  'assert(selfCancelContinued == true and selfCancelAfterYield == nil)',
  'fetch-self-cancel-result.lua',
), true);
assert.equal(runtimeInternals.tasks.size, 0, 'self-cancellation closes the coroutine after lua_resume returns');
assert.equal(errors.length, 0, 'self-cancellation does not close an active Lua coroutine or report an error');

globalThis.fetch = (async () => ({
  status: 200, ok: true, url: 'https://aurora.test/large', body: null,
  statusText: 'OK', headers: new Headers(), arrayBuffer: async () => new TextEncoder().encode('x'.repeat(1024 * 1024 + 1)).buffer,
}) as Response) as typeof fetch;
assert.equal(await runtime.execute('task.spawn(function() task.await(fetch("/large")) end)', 'fetch-size-limit.lua'), true);
runNextTimer();
for (let turn = 0; turn < 8; turn++) await Promise.resolve();
runNextTimer();
assert.match(String(errors.at(-1)?.error), /1 MiB/);
errors.length = 0;

let finishHeadroomFetch: ((response: Response) => void) | null = null;
globalThis.fetch = (() => new Promise<Response>((resolve) => { finishHeadroomFetch = resolve; })) as typeof fetch;
button.setAttribute('data-close-count', '0');
assert.equal(await runtime.execute(`task.spawn(function()
  local keep = {}
  for i = 1, 44 do keep[i] = string.rep(string.char(64 + (i % 26)), 256 * 1024) end
  local resource <close> = setmetatable({}, { __close = function()
    local node = document:getElementById('go')
    local count = tonumber(node:getAttribute('data-close-count')) or 0
    node:setAttribute('data-close-count', tostring(count + 1))
  end })
  task.await(fetch("/headroom"))
end)`, 'fetch-memory-headroom.lua'), true);
runNextTimer();
const luaInternals = runtime as unknown as { module: any; tasks: Map<number, { thread: number; awaitingFetchId: number | null }> };
const headroomTask = [...luaInternals.tasks.values()].find((task) => task.awaitingFetchId !== null);
assert.ok(headroomTask, `fetch with a large retained Lua string should suspend the task: ${errors.map((entry) => String(entry.error)).join('\n')}`);
const headroomRemaining = luaInternals.module._aurora_lua_memory_remaining(headroomTask.thread);
assert.ok(headroomRemaining < 1024 * 1024 + 64 * 1024,
  `test setup should leave less Lua memory than the response plus the protected margin (remaining=${headroomRemaining})`);
finishHeadroomFetch?.({
  status: 200, ok: true, url: 'https://aurora.test/headroom', body: null,
  statusText: 'OK', headers: new Headers(), arrayBuffer: async () => new TextEncoder().encode('x'.repeat(1024 * 1024)).buffer,
} as Response);
for (let turn = 0; turn < 8; turn++) await Promise.resolve();
runNextTimer();
assert.match(String(errors.at(-1)?.error), /insufficient room/i, 'fetch response must not overrun the Lua memory quota');
assert.equal(button.getAttribute('data-close-count'), '1', 'a suspended task failure closes its Lua to-be-closed resources exactly once');
errors.length = 0;

let disposedSignal: AbortSignal | null = null;
let resolveDisposedFetch: ((response: Response) => void) | null = null;
globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((resolve) => {
  disposedSignal = init?.signal ?? null;
  // Model a host fetch implementation that settles even after its signal is aborted.
  resolveDisposedFetch = resolve;
})) as typeof fetch;
assert.equal(await runtime.execute('task.spawn(function() local response = task.await(fetch("/dispose")); document:getElementById("go").textContent = response:text() end)', 'fetch-dispose.lua'), true);
runNextTimer();
assert.equal(await runtime.execute('setTimeout(function() document:getElementById("go").textContent = "timeout-fired" end, 0)', 'timeout.lua'), true);
// The timeout was appended after the pending fetch; run its one-shot callback.
for (let turn = 0; turn < 8 && button.textContent !== 'timeout-fired'; turn++) runNextTimer();
assert.equal(button.textContent, 'timeout-fired', 'one-shot timer retains its callback through invocation');
assert.equal(errors.length, 0, errors.map((entry) => String(entry.error)).join('\n'));
button.textContent = 'still-before-late-response';
recursiveDispatch = true;
assert.equal(await runtime.execute('window:addEventListener("recurse", function() print("nested") end); print("outer")', 'callback-budget.lua'), true);
recursiveDispatch = false;
const nestedCalls = logs.filter((entry) => entry.parts[0] === 'nested').length;
assert(nestedCalls > 0 && nestedCalls <= 64, 'reentrant event callbacks are bounded per scheduler flush');
assert.match(String(errors.at(-1)?.error), /deferred callback budget/i);
errors.length = 0;
logs.length = 0;

assert.equal(await runtime.execute('local value <const> = 1; value = 2', 'const-write.lua'), false);
assert.match(String(errors[0]?.error), /const/i, 'Lua rejects writes to <const> at compile time');
errors.length = 0;
assert.equal(await runtime.execute('local ok = pcall(function() return string.rep("x", 33554432) end); assert(not ok)', 'memory-limit.lua'), true);
assert.equal(errors.length, 0, 'per-state allocator rejects oversized Lua allocations');
assert.equal(await runtime.execute('pcall(function() while true do end end)', 'pcall-loop.lua'), false);
assert.equal(errors.length, 1, 'pcall cannot swallow the instruction budget');
errors.length = 0;
assert.equal(await runtime.execute('assert(io == nil); while true do end', 'loop.lua'), false);
assert.equal(errors.length, 1, 'instruction/time budget must stop a non-terminating Lua script');
errors.length = 0;
assert.throws(() => runtime.hostToLua({ secret: true }), /unregistered host object/);

const oversizedHostText = 'h'.repeat(5 * 1024 * 1024 + 1);
const largeHostText = elementWithStyle('div');
largeHostText.id = 'lua-large-host-text';
largeHostText.textContent = oversizedHostText;
body.appendChild(largeHostText);
const originalTextEncoderEncode = TextEncoder.prototype.encode;
let encodedOversizedHostText = false;
TextEncoder.prototype.encode = function (input?: string) {
  if (input === oversizedHostText) encodedOversizedHostText = true;
  return originalTextEncoderEncode.call(this, input);
};
try {
  assert.equal(await runtime.execute(`
    local ok, reason = pcall(function()
      return document:getElementById("lua-large-host-text").textContent
    end)
    assert(not ok and tostring(reason):find("textContent exceeds", 1, true))
  `, 'host-string-limit.lua'), true, errors.map((entry) => String(entry.error)).join('\n'));
  assert.equal(encodedOversizedHostText, false, 'oversized host strings are rejected before TextEncoder allocates bytes');
} finally {
  TextEncoder.prototype.encode = originalTextEncoderEncode;
}

const largeSequenceRoot = elementWithStyle('div');
largeSequenceRoot.id = 'lua-large-sequence-root';
for (let index = 0; index < 4097; index++) {
  const child = elementWithStyle('span');
  child.className = 'lua-large-sequence-match';
  child.parentNode = largeSequenceRoot;
  largeSequenceRoot.childNodes.push(child);
}
body.appendChild(largeSequenceRoot);
assert.equal(await runtime.execute(`
  local root = document:getElementById("lua-large-sequence-root")
  local queries = {
    function() return root:querySelectorAll(".lua-large-sequence-match") end,
    function() return document:querySelectorAll(".lua-large-sequence-match") end,
    function() return root.childNodes end,
    function() return root.children end,
    function() return document:getElementsByTagName("span") end,
    function() return document:getElementsByClassName("lua-large-sequence-match") end,
  }
  for _, query in ipairs(queries) do
    local ok, reason = pcall(query)
    assert(not ok and tostring(reason):find("4096-item", 1, true))
  end
  local repeatedParams = URLSearchParams(string.rep("x=1&", 4096) .. "x=1")
  local allOk, allReason = pcall(function() return repeatedParams:getAll("x") end)
  assert(not allOk and tostring(allReason):find("4096-item", 1, true))
  local boundedLists = URLSearchParams(string.rep("x=1&", 4095) .. "x=1")
  assert(#boundedLists:keys() == 4096 and #boundedLists:values() == 4096)
  local entriesOk, entriesReason = pcall(function() return boundedLists:entries() end)
  assert(not entriesOk and tostring(entriesReason):find("4096-item", 1, true))
  local maxEntries = URLSearchParams(string.rep("x=1&", 1364) .. "x=1")
  assert(#maxEntries:entries() == 1365)
`, 'host-sequence-limit.lua'), true);

const largeFormData = elementWithStyle('form');
largeFormData.id = 'lua-large-form-data';
for (let index = 0; index < 4097; index++) {
  const control = elementWithStyle('input');
  control.setAttribute('name', `field-${index}`);
  control.value = 'x';
  control.parentNode = largeFormData;
  largeFormData.childNodes.push(control);
}
body.appendChild(largeFormData);
const smallFormData = elementWithStyle('form');
smallFormData.id = 'lua-small-form-data';
const smallFormControl = elementWithStyle('input');
smallFormControl.setAttribute('name', 'status');
smallFormControl.value = 'ready';
smallFormControl.parentNode = smallFormData;
smallFormData.childNodes.push(smallFormControl);
body.appendChild(smallFormData);
assert.equal(await runtime.execute(`
  local ok, reason = pcall(function()
    return FormData(document:getElementById("lua-large-form-data"))
  end)
  assert(not ok and tostring(reason):find("4096-entry", 1, true))
  local small = FormData(document:getElementById("lua-small-form-data"))
  assert(small:get("status") == "ready")
  local keys, values, entries = small:keys(), small:values(), small:entries()
  assert(#keys == 1 and keys[1] == "status" and #values == 1 and values[1] == "ready")
  assert(#entries == 1 and entries[1][1] == "status" and entries[1][2] == "ready")
`, 'form-data-preflight.lua'), true);
const oversizedFormValue = 'v'.repeat(4 * 1024 * 1024 + 1);
const oversizedForm = elementWithStyle('form');
oversizedForm.id = 'lua-oversized-form-data';
const oversizedFormControl = elementWithStyle('input');
oversizedFormControl.setAttribute('name', 'oversized');
oversizedFormControl.value = oversizedFormValue;
oversizedFormControl.parentNode = oversizedForm;
oversizedForm.childNodes.push(oversizedFormControl);
body.appendChild(oversizedForm);
const originalFormTextEncoderEncode = TextEncoder.prototype.encode;
let encodedOversizedFormValue = false;
TextEncoder.prototype.encode = function (input?: string) {
  if (input === oversizedFormValue) encodedOversizedFormValue = true;
  return originalFormTextEncoderEncode.call(this, input);
};
try {
  assert.equal(await runtime.execute(`
    local ok, reason = pcall(function()
      return FormData(document:getElementById("lua-oversized-form-data"))
    end)
    assert(not ok and tostring(reason):find("4194304-byte", 1, true))
  `, 'form-data-byte-preflight.lua'), true, errors.map((entry) => String(entry.error)).join('\n'));
  assert.equal(encodedOversizedFormValue, false, 'FormData byte limits are checked without allocating encoded copies');
} finally {
  TextEncoder.prototype.encode = originalFormTextEncoderEncode;
}

const selectorBudgetRoot = elementWithStyle('div');
selectorBudgetRoot.id = 'lua-selector-budget-root';
let selectorBudgetLeaf = selectorBudgetRoot;
for (let index = 0; index < 1500; index++) {
  const child = elementWithStyle('i');
  child.className = 'lua-selector-budget-node';
  child.parentNode = selectorBudgetLeaf;
  selectorBudgetLeaf.childNodes.push(child);
  selectorBudgetLeaf = child;
}
selectorBudgetLeaf.id = 'lua-selector-budget-leaf';
body.appendChild(selectorBudgetRoot);
assert.throws(
  () => selectorBudgetLeaf.closest('', createSelectorMatchBudget(0)),
  /0-work limit/,
);
const attributeBudgetElement = elementWithStyle('div');
attributeBudgetElement.setAttribute('data-budget-attribute', 'value');
assert.throws(
  () => matchesSelector(attributeBudgetElement, '[*|missing]', undefined, attributeBudgetElement, undefined,
    createSelectorMatchBudget(15)),
  /15-work limit/,
);
assert.throws(
  () => matchesSelector(selectorBudgetLeaf, ':lang(en)', undefined, selectorBudgetLeaf, undefined,
    createSelectorMatchBudget(14)),
  /14-work limit/,
);
const styleBudgetElement = elementWithStyle('div');
styleBudgetElement.className = 'cascade-budget';
const styleBudgetSelector = parseSelectorList('.cascade-budget')?.[0];
assert.ok(styleBudgetSelector);
styleBudgetSelector.compounds[0].simples = Array(40_000).fill(styleBudgetSelector.compounds[0].simples[0]);
assert.throws(
  () => matchForStyle(styleBudgetElement, styleBudgetSelector),
  /1048576-work limit/,
);
const scopeBudgetRoot = document.createElement('div');
scopeBudgetRoot.className = 'scope-budget-root';
body.appendChild(scopeBudgetRoot);
let scopeBudgetParent = scopeBudgetRoot;
for (let index = 0; index < 24; index++) {
  const child = document.createElement('div');
  child.parentNode = scopeBudgetParent;
  scopeBudgetParent.childNodes.push(child);
  scopeBudgetParent = child;
}
const scopeBudgetTarget = document.createElement('div');
scopeBudgetTarget.className = 'scope-budget-target scope-budget-start scope-budget-limit';
scopeBudgetTarget.parentNode = scopeBudgetParent;
scopeBudgetParent.childNodes.push(scopeBudgetTarget);
const scopeBudgetSheet = parseStylesheet(`
  @scope (*) { .scope-budget-target.scope-budget-start { background-color: green; } }
  @scope (.scope-budget-root) to (*) { .scope-budget-target.scope-budget-limit { border-top-width: 5px; } }
  .scope-budget-target { color: red; }
`);
const scopedRules = scopeBudgetSheet.rules.filter((rule) => 'scopes' in rule && rule.scopes.length) as any[];
const makeExpensiveNeverMatch = () => {
  const complex = parseSelectorList('*')?.[0];
  const universal = complex?.compounds[0]?.simples[0];
  const impossible = parseSelectorList('#scope-budget-never')?.[0]?.compounds[0]?.simples[0];
  assert.ok(complex && universal && impossible);
  complex.compounds[0]!.simples = [...Array(60_000).fill(universal), impossible];
  return [complex];
};
scopedRules[0]!.scopes[0]!.start = makeExpensiveNeverMatch();
scopedRules[1]!.scopes[0]!.limit = makeExpensiveNeverMatch();
const scopeBudgetStyleEngine = new StyleEngine({
  viewport: { width: 800, height: 600 },
  rootFontSize: 16,
  sheets: [scopeBudgetSheet],
  uaSheet: parseStylesheet(''),
  mediaActive: () => true,
  containerActive: () => false,
});
const scopeBudgetComputed = scopeBudgetStyleEngine.computeStyle(scopeBudgetTarget, null);
assert.match(scopeBudgetComputed.get('color'), /255,\s*0,\s*0/,
  'a scoped selector work-limit failure does not prevent unrelated declarations from cascading');
assert.doesNotMatch(scopeBudgetComputed.get('background-color'), /0,\s*128,\s*0/,
  'a @scope start selector over budget fails closed');
assert.notEqual(scopeBudgetComputed.get('border-top-width'), '5px',
  'a @scope limit selector over budget fails closed');

const aggregateBudgetRoot = document.createElement('div');
aggregateBudgetRoot.className = 'cascade-aggregate-budget-target';
aggregateBudgetRoot.setAttribute('style', 'font-weight: 700');
body.appendChild(aggregateBudgetRoot);
const aggregateBudgetSibling = document.createElement('div');
aggregateBudgetSibling.className = 'cascade-aggregate-budget-target';
body.appendChild(aggregateBudgetSibling);
const aggregateBudgetSheet = parseStylesheet(`
  .cascade-aggregate-budget-target { color: red; }
  .cascade-aggregate-budget-target { border-top-width: 7px; }
  .cascade-aggregate-budget-target { margin-left: 9px; }
  .cascade-aggregate-budget-target { background-color: green; }
`);
const aggregateBudgetRules = aggregateBudgetSheet.rules.filter((rule) => 'selectors' in rule) as any[];
assert.equal(aggregateBudgetRoot.classList.contains('cascade-aggregate-budget-target'), true,
  'the aggregate budget target exposes its expected class token');
assert.deepEqual(aggregateBudgetRules[0]!.selectors[0].compounds[0]!.simples[0], {
  kind: 'class', name: 'cascade-aggregate-budget-target',
}, 'the first aggregate budget rule parses as the expected class selector');
const makeAggregateBudgetSelector = () => {
  const template = parseSelectorList('.cascade-aggregate-budget-target')?.[0];
  const universal = parseSelectorList('*')?.[0]?.compounds[0]?.simples[0];
  const impossible = parseSelectorList('.cascade-aggregate-budget-impossible')?.[0]?.compounds[0]?.simples[0];
  assert.ok(template && universal && impossible);
  const complex = structuredClone(template);
  complex.compounds[0]!.simples = [...Array(30_000).fill(universal),
    ...complex.compounds[0]!.simples, impossible];
  return complex;
};
aggregateBudgetRules[1]!.selectors = [makeAggregateBudgetSelector()];
aggregateBudgetRules[2]!.selectors = [makeAggregateBudgetSelector()];
assert.equal(matchForStyle(aggregateBudgetRoot, aggregateBudgetRules[0]!.selectors[0]), null,
  'the aggregate budget fixture starts with a matching inexpensive selector');
const cascadePassBudget = createSelectorMatchBudget(100_000);
const aggregateBudgetStyleEngine = new StyleEngine({
  viewport: { width: 800, height: 600 },
  rootFontSize: 16,
  sheets: [aggregateBudgetSheet],
  uaSheet: parseStylesheet(''),
  mediaActive: () => true,
  containerActive: () => false,
  selectorMatchBudget: cascadePassBudget,
});
const aggregateBudgetRootStyle = aggregateBudgetStyleEngine.computeStyle(aggregateBudgetRoot, null);
const aggregateBudgetSiblingStyle = aggregateBudgetStyleEngine.computeStyle(aggregateBudgetSibling, null);
assert.equal(cascadePassBudget.exceeded, true,
  'several individually bounded stylesheet selectors consume the shared recascade budget');
assert.match(aggregateBudgetRootStyle.get('color'), /255,\s*0,\s*0/,
  'rules matched before aggregate exhaustion keep their declarations');
assert.equal(aggregateBudgetRootStyle.get('font-weight'), '700',
  'inline declarations still apply after selector matching exhausts the aggregate budget');
assert.doesNotMatch(aggregateBudgetRootStyle.get('background-color'), /0,\s*128,\s*0/,
  'rules after aggregate exhaustion fail closed for the current element');
assert.doesNotMatch(aggregateBudgetSiblingStyle.get('background-color'), /0,\s*128,\s*0/,
  'aggregate exhaustion skips later selector matches in document recascade order');

const siblingBudgetRoot = elementWithStyle('div');
siblingBudgetRoot.id = 'lua-selector-sibling-budget-root';
for (let index = 0; index < 1500; index++) {
  const sibling = elementWithStyle('span');
  sibling.className = 'lua-selector-budget-sibling';
  sibling.parentNode = siblingBudgetRoot;
  siblingBudgetRoot.childNodes.push(sibling);
}
body.appendChild(siblingBudgetRoot);
assert.equal(await runtime.execute(`
  local root = document:getElementById("lua-selector-budget-root")
  local longOk, longReason = pcall(function() return root:querySelector(string.rep("a", 4097)) end)
  assert(not longOk and tostring(longReason):find("4096-character", 1, true))
  assert(not root:matches("#" .. string.rep("x", 4095)), "a 4096-character selector is accepted")
  local hasOk, hasReason = pcall(function() return root:querySelectorAll(":has(.lua-selector-never)") end)
  assert(not hasOk and tostring(hasReason):find("1048576-work", 1, true))
  local nthOk, nthReason = pcall(function()
    return document:getElementById("lua-selector-sibling-budget-root"):querySelectorAll(
      ":nth-child(odd of .lua-selector-budget-sibling)")
  end)
  assert(not nthOk and tostring(nthReason):find("1048576-work", 1, true))
  local siblingOk, siblingReason = pcall(function()
    return document:getElementById("lua-selector-sibling-budget-root"):querySelectorAll(
      ".lua-selector-never ~ .lua-selector-budget-sibling")
  end)
  assert(not siblingOk and tostring(siblingReason):find("1048576-work", 1, true))
  local matchesOk, matchesReason = pcall(function() return root:matches(":has(:has(.lua-selector-never))") end)
  assert(not matchesOk and tostring(matchesReason):find("1048576-work", 1, true))
  local leaf = document:getElementById("lua-selector-budget-leaf")
  local closestOk, closestReason = pcall(function() return leaf:closest(":has(.lua-selector-never)") end)
  assert(not closestOk and tostring(closestReason):find("1048576-work", 1, true))
  assert(#root:querySelectorAll(".lua-selector-budget-node") == 1500)
`, 'host-selector-work-limit.lua'), true, errors.map((entry) => String(entry.error)).join('\n'));

const boundedHtmlRoot = elementWithStyle('div');
boundedHtmlRoot.id = 'lua-bounded-html-root';
const boundedHtmlChild = elementWithStyle('span');
boundedHtmlChild.setAttribute('data-note', 'a&b');
boundedHtmlChild.appendChild(document.createTextNode('x&y'));
boundedHtmlRoot.appendChild(boundedHtmlChild);
body.appendChild(boundedHtmlRoot);
const oversizedTextRoot = elementWithStyle('div');
oversizedTextRoot.id = 'lua-oversized-text-root';
oversizedTextRoot.appendChild(document.createTextNode('x'.repeat(5 * 1024 * 1024 + 1)));
body.appendChild(oversizedTextRoot);
const oversizedHtmlRoot = elementWithStyle('div');
oversizedHtmlRoot.id = 'lua-oversized-html-root';
oversizedHtmlRoot.appendChild(document.createTextNode('&'.repeat(1_048_577)));
body.appendChild(oversizedHtmlRoot);
const textContentDescriptor = Object.getOwnPropertyDescriptor(DomNode.prototype, 'textContent')!;
const innerHtmlDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML')!;
const outerHtmlDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'outerHTML')!;
Object.defineProperty(DomNode.prototype, 'textContent', {
  configurable: true,
  get() { throw new Error('unbounded textContent getter was called'); },
  set: textContentDescriptor.set,
});
Object.defineProperty(Element.prototype, 'innerHTML', {
  configurable: true,
  get() { throw new Error('unbounded innerHTML getter was called'); },
  set: innerHtmlDescriptor.set,
});
Object.defineProperty(Element.prototype, 'outerHTML', {
  configurable: true,
  get() { throw new Error('unbounded outerHTML getter was called'); },
  set: outerHtmlDescriptor.set,
});
try {
  const boundedStringResult = await runtime.execute(`
    local root = document:getElementById("lua-bounded-html-root")
    assert(root.textContent == "x&y")
    assert(root.innerHTML == '<span data-note="a&amp;b">x&amp;y</span>')
    assert(root.outerHTML == '<div id="lua-bounded-html-root"><span data-note="a&amp;b">x&amp;y</span></div>')
    local setterOk = pcall(function() root.outerHTML = "<p>replace</p>" end)
    assert(not setterOk and root.innerHTML == '<span data-note="a&amp;b">x&amp;y</span>',
      "outerHTML is read-only in the current Lua binding")
    local textOk, textReason = pcall(function()
      return document:getElementById("lua-oversized-text-root").textContent
    end)
    assert(not textOk and tostring(textReason):find("DOM textContent exceeds", 1, true))
    local htmlOk, htmlReason = pcall(function()
      return document:getElementById("lua-oversized-html-root").innerHTML
    end)
    assert(not htmlOk and tostring(htmlReason):find("DOM innerHTML exceeds", 1, true))
    local outerHtmlOk, outerHtmlReason = pcall(function()
      return document:getElementById("lua-oversized-html-root").outerHTML
    end)
    assert(not outerHtmlOk and tostring(outerHtmlReason):find("DOM innerHTML exceeds", 1, true))
  `, 'host-bounded-dom-strings.lua');
  assert.equal(boundedStringResult, true,
    JSON.stringify({ errors: errors.slice(-5).map((entry) => String(entry.error)), logs: logs.slice(-5) }));
} finally {
  Object.defineProperty(DomNode.prototype, 'textContent', textContentDescriptor);
  Object.defineProperty(Element.prototype, 'innerHTML', innerHtmlDescriptor);
  Object.defineProperty(Element.prototype, 'outerHTML', outerHtmlDescriptor);
}

const largeTraversalRoot = elementWithStyle('form');
largeTraversalRoot.id = 'lua-large-traversal-root';
const repeatedTextNode = document.createTextNode('x');
largeTraversalRoot.childNodes = Array(65_537).fill(repeatedTextNode);
body.appendChild(largeTraversalRoot);
assert.throws(() => largeTraversalRoot.reset(), /DOM traversal exceeds the 65536-node limit/);
assert.equal(await runtime.execute(`
  local root = document:getElementById("lua-large-traversal-root")
  local formOk, formReason = pcall(function() return FormData(root) end)
  assert(not formOk and tostring(formReason):find("65536-node", 1, true))
  local ok, reason = pcall(function() return root:querySelectorAll(".no-such-match") end)
  assert(not ok and tostring(reason):find("65536-node", 1, true))
  local documentOk, documentReason = pcall(function() return document:querySelectorAll(".no-such-match") end)
  assert(not documentOk and tostring(documentReason):find("65536-node", 1, true))
  local childrenOk, childrenReason = pcall(function() return root.children end)
  assert(not childrenOk and tostring(childrenReason):find("65536-node", 1, true))
  local missingOk, missingReason = pcall(function() return document:getElementById("lua-no-such-node") end)
  assert(not missingOk and tostring(missingReason):find("65536-node", 1, true))
  local textOk, textReason = pcall(function() return root.textContent end)
  assert(not textOk and tostring(textReason):find("65536-node", 1, true))
  local htmlOk, htmlReason = pcall(function() return root.innerHTML end)
  assert(not htmlOk and tostring(htmlReason):find("65536-node", 1, true))
  local outerHtmlOk, outerHtmlReason = pcall(function() return root.outerHTML end)
  assert(not outerHtmlOk and tostring(outerHtmlReason):find("65536-node", 1, true))
`, 'host-dom-traversal-limit.lua'), true, errors.map((entry) => String(entry.error)).join('\n'));
assert.equal(errors.length, 0, errors.map((entry) => String(entry.error)).join('\n'));

const functionTokensBeforeCallbackScheduleFailures = runtimeInternals.functionTokens.size;
const originalCallbackScheduleTimeout = engine.scheduleTimeout;
const originalCallbackScheduleInterval = engine.scheduleInterval;
const originalCallbackScheduleRaf = engine.scheduleRaf;
try {
  engine.scheduleTimeout = () => { throw new Error('simulated callback timeout scheduling failure'); };
  engine.scheduleInterval = () => { throw new Error('simulated callback interval scheduling failure'); };
  engine.scheduleRaf = () => { throw new Error('simulated callback raf scheduling failure'); };
  assert.equal(await runtime.execute(`
    local timeoutOk, timeoutReason = pcall(function() setTimeout(function() end, 0) end)
    local intervalOk, intervalReason = pcall(function() setInterval(function() end, 1) end)
    local rafOk, rafReason = pcall(function() requestAnimationFrame(function() end) end)
    assert(not timeoutOk and tostring(timeoutReason):find("simulated callback timeout scheduling failure", 1, true))
    assert(not intervalOk and tostring(intervalReason):find("simulated callback interval scheduling failure", 1, true))
    assert(not rafOk and tostring(rafReason):find("simulated callback raf scheduling failure", 1, true))
  `, 'callback-timer-scheduler-failure.lua'), true);
} finally {
  engine.scheduleTimeout = originalCallbackScheduleTimeout;
  engine.scheduleInterval = originalCallbackScheduleInterval;
  engine.scheduleRaf = originalCallbackScheduleRaf;
}
assert.equal(runtimeInternals.timers.size, 0, 'scheduler failures roll back Lua callback timer records');
assert.equal(timers.size, 0, 'scheduler failures leave no host timer');
assert.equal(runtimeInternals.functionTokens.size, functionTokensBeforeCallbackScheduleFailures,
  'scheduler failures release callback function references');

const queuedLuaMicrotasks: Array<{ callback: () => void; onDiscard?: () => void }> = [];
const originalMicrotaskEnqueue = engine.enqueuePlatformMicrotask;
const timerIdsBeforeMicrotaskOrder = new Set(timers.keys());
const logStartBeforeMicrotasks = logs.length;
const functionTokensBeforeMicrotasks = runtimeInternals.functionTokens.size;
engine.enqueuePlatformMicrotask = (callback: () => void, _owner: object, onDiscard?: () => void) => {
  queuedLuaMicrotasks.push({ callback, onDiscard });
  return true;
};
try {
  assert.equal(await runtime.execute(`
    window:queueMicrotask(function() print("window-microtask") end)
    queueMicrotask(function() print("global-microtask") end)
    setTimeout(function() print("macro-task") end, 0)
    print("synchronous")
  `, 'queue-microtask-order.lua'), true);
  assert.deepEqual(logs.slice(logStartBeforeMicrotasks).map((entry) => entry.parts[0]), ['synchronous']);
  assert.equal(queuedLuaMicrotasks.length, 2, 'Window and global queueMicrotask use the Engine queue');
  assert.equal(runtimeInternals.pendingMicrotasks.size, 2);
  queuedLuaMicrotasks.shift()!.callback();
  queuedLuaMicrotasks.shift()!.callback();
  assert.deepEqual(logs.slice(logStartBeforeMicrotasks).map((entry) => entry.parts[0]),
    ['synchronous', 'window-microtask', 'global-microtask'], 'queued callbacks run after the chunk in FIFO order');
  assert.equal(runtimeInternals.pendingMicrotasks.size, 0, 'running microtasks releases their pending records');
  assert.equal(runtimeInternals.functionTokens.size, functionTokensBeforeMicrotasks + 1,
    'running microtasks releases their references while the following timer remains retained');
  const macroTask = [...timers.entries()].find(([id]) => !timerIdsBeforeMicrotaskOrder.has(id));
  assert.ok(macroTask, 'queueMicrotask test schedules its following macrotask');
  timers.delete(macroTask[0]);
  macroTask[1].callback();
  assert.equal(runtimeInternals.functionTokens.size, functionTokensBeforeMicrotasks,
    'the following timer releases its own Lua callback reference after invocation');
  assert.deepEqual(logs.slice(logStartBeforeMicrotasks).map((entry) => entry.parts[0]),
    ['synchronous', 'window-microtask', 'global-microtask', 'macro-task']);
  logs.length = 0;
} finally {
  if (originalMicrotaskEnqueue === undefined) delete engine.enqueuePlatformMicrotask;
  else engine.enqueuePlatformMicrotask = originalMicrotaskEnqueue;
}

let discardedLuaMicrotask: { callback: () => void; onDiscard?: () => void } | undefined;
const functionTokensBeforeMicrotaskDiscard = runtimeInternals.functionTokens.size;
engine.enqueuePlatformMicrotask = (callback: () => void, _owner: object, onDiscard?: () => void) => {
  discardedLuaMicrotask = { callback, onDiscard };
  return true;
};
try {
  const logStartBeforeDiscard = logs.length;
  assert.equal(await runtime.execute('queueMicrotask(function() print("discarded-microtask") end)',
    'queue-microtask-discard.lua'), true);
  assert.equal(runtimeInternals.pendingMicrotasks.size, 1);
  discardedLuaMicrotask?.onDiscard?.();
  assert.equal(runtimeInternals.pendingMicrotasks.size, 0, 'discarding a queued microtask releases its pending record');
  assert.equal(runtimeInternals.functionTokens.size, functionTokensBeforeMicrotaskDiscard,
    'discarding a queued microtask releases its Lua callback reference');
  discardedLuaMicrotask?.callback();
  assert.equal(logs.slice(logStartBeforeDiscard).some((entry) => entry.parts[0] === 'discarded-microtask'), false,
    'discarded microtasks do not invoke their callback');
} finally {
  if (originalMicrotaskEnqueue === undefined) delete engine.enqueuePlatformMicrotask;
  else engine.enqueuePlatformMicrotask = originalMicrotaskEnqueue;
}

const functionTokensBeforeRejectedMicrotask = runtimeInternals.functionTokens.size;
const rejectMicrotaskEnqueue = engine.enqueuePlatformMicrotask;
engine.enqueuePlatformMicrotask = () => false;
assert.equal(await runtime.execute(`
  local ok, reason = pcall(queueMicrotask, function() end)
  assert(not ok and tostring(reason):find("microtask queue is disposed", 1, true))
`, 'queue-microtask-enqueue-rejected.lua'), true);
assert.equal(runtimeInternals.pendingMicrotasks.size, 0, 'a rejected microtask enqueue releases its pending record');
assert.equal(runtimeInternals.functionTokens.size, functionTokensBeforeRejectedMicrotask,
  'a rejected microtask enqueue releases its Lua callback reference');
if (rejectMicrotaskEnqueue === undefined) delete engine.enqueuePlatformMicrotask;
else engine.enqueuePlatformMicrotask = rejectMicrotaskEnqueue;

const queuedMicrotaskLimit: Array<{ callback: () => void; onDiscard?: () => void }> = [];
const functionTokensBeforeMicrotaskQuota = runtimeInternals.functionTokens.size;
engine.enqueuePlatformMicrotask = (callback: () => void, _owner: object, onDiscard?: () => void) => {
  queuedMicrotaskLimit.push({ callback, onDiscard });
  return true;
};
try {
  assert.equal(await runtime.execute(`
    local callback = function() end
    for index = 1, 1024 do queueMicrotask(callback) end
    local ok, reason = pcall(queueMicrotask, callback)
    assert(not ok and tostring(reason):find("1024 pending callbacks per runtime", 1, true))
  `, 'queue-microtask-quota.lua'), true);
  assert.equal(queuedMicrotaskLimit.length, 1024);
  assert.equal(runtimeInternals.pendingMicrotasks.size, 1024);
  for (const queued of queuedMicrotaskLimit) queued.onDiscard?.();
  assert.equal(runtimeInternals.pendingMicrotasks.size, 0, 'discarding the bounded queue releases all records');
  assert.equal(runtimeInternals.functionTokens.size, functionTokensBeforeMicrotaskQuota,
    'discarding the bounded queue releases the callback reference');
} finally {
  if (originalMicrotaskEnqueue === undefined) delete engine.enqueuePlatformMicrotask;
  else engine.enqueuePlatformMicrotask = originalMicrotaskEnqueue;
}

const queuedMicrotaskReentry: Array<{ callback: () => void; onDiscard?: () => void }> = [];
const functionTokensBeforeMicrotaskReentry = runtimeInternals.functionTokens.size;
const errorCountBeforeMicrotaskReentry = errors.length;
engine.enqueuePlatformMicrotask = (callback: () => void, _owner: object, onDiscard?: () => void) => {
  queuedMicrotaskReentry.push({ callback, onDiscard });
  return true;
};
try {
  assert.equal(await runtime.execute(`
    local reentered = false
    local callback = function()
      if not reentered then
        reentered = true
        queueMicrotask(function() end)
      end
    end
    for index = 1, 1024 do queueMicrotask(callback) end
  `, 'queue-microtask-reentry-at-quota.lua'), true);
  assert.equal(runtimeInternals.pendingMicrotasks.size, 1024);
  queuedMicrotaskReentry[0]!.callback();
  assert.equal(queuedMicrotaskReentry.length, 1025,
    'a running callback can enqueue a replacement at the pending callback limit');
  assert.equal(runtimeInternals.pendingMicrotasks.size, 1024,
    'the running callback leaves exactly 1024 queued callbacks after re-enqueue');
  assert.equal(errors.length, errorCountBeforeMicrotaskReentry, 're-enqueue at the limit does not report an overflow');
  for (const queued of queuedMicrotaskReentry) queued.onDiscard?.();
  assert.equal(runtimeInternals.pendingMicrotasks.size, 0);
  assert.equal(runtimeInternals.functionTokens.size, functionTokensBeforeMicrotaskReentry,
    'discarding the re-entry queue releases all retained callback references');
} finally {
  if (originalMicrotaskEnqueue === undefined) delete engine.enqueuePlatformMicrotask;
  else engine.enqueuePlatformMicrotask = originalMicrotaskEnqueue;
}

const originalCollisionScheduleTimeout = engine.scheduleTimeout;
const originalCollisionScheduleRaf = engine.scheduleRaf;
const originalCollisionClearTimer = engine.clearTimer;
const originalCollisionCancelRaf = engine.cancelRaf;
let collisionTimeoutCallback: (() => void) | null = null;
let collisionRafCallback: ((time: number) => void) | null = null;
try {
  engine.scheduleTimeout = (callback: () => void) => { collisionTimeoutCallback = callback; return 77; };
  engine.scheduleRaf = (callback: (time: number) => void) => { collisionRafCallback = callback; return 77; };
  engine.clearTimer = (hostId: number) => {
    assert.equal(hostId, 77);
    collisionTimeoutCallback = null;
  };
  engine.cancelRaf = (hostId: number) => {
    assert.equal(hostId, 77);
    collisionRafCallback = null;
  };
  assert.equal(await runtime.execute(`
    collision_timeout_id = setTimeout(function() end, 1000)
    collision_raf_id = requestAnimationFrame(function() end)
    assert(collision_timeout_id ~= collision_raf_id)
  `, 'callback-timer-host-id-collision.lua'), true);
  assert.equal(runtimeInternals.timers.size, 2, 'timer and rAF records stay distinct when host IDs collide');
  assert.deepEqual([...runtimeInternals.timers.values()].map((record: any) => [record.kind, record.hostId]), [
    ['timeout', 77], ['raf', 77],
  ]);
  assert.notEqual(collisionTimeoutCallback, null);
  assert.notEqual(collisionRafCallback, null);
  assert.equal(await runtime.execute('clearTimeout(collision_timeout_id)', 'callback-timer-host-id-clear.lua'), true);
  assert.equal(runtimeInternals.timers.size, 1, 'clearing a timeout leaves the rAF record active');
  assert.equal([...runtimeInternals.timers.values()][0].kind, 'raf');
  assert.equal(collisionTimeoutCallback, null);
  assert.notEqual(collisionRafCallback, null, 'clearing the timeout does not cancel the rAF sharing its host ID');
  assert.equal(await runtime.execute('cancelAnimationFrame(collision_raf_id)', 'callback-timer-host-id-cancel.lua'), true);
  assert.equal(runtimeInternals.timers.size, 0);
  assert.equal(collisionRafCallback, null);
} finally {
  engine.scheduleTimeout = originalCollisionScheduleTimeout;
  engine.scheduleRaf = originalCollisionScheduleRaf;
  engine.clearTimer = originalCollisionClearTimer;
  engine.cancelRaf = originalCollisionCancelRaf;
}

assert.equal(runtimeInternals.timers.size, 0, 'the runtime starts the quota check with no callback timers');
assert.equal(timers.size, 0, 'the host starts the quota check with no callback timers');

const intervalErrorCount = errors.length;
assert.equal(await runtime.execute(`
  budget_exhausted_interval = setInterval(function() while true do end end, 1)
`, 'budget-exhausted-interval.lua'), true);
const exhaustedIntervalEntry = [...runtimeInternals.timers.entries()]
  .find(([, record]: [number, any]) => record.kind === 'interval');
assert.ok(exhaustedIntervalEntry, 'the quota test registered an interval');
const [exhaustedIntervalId, exhaustedIntervalRecord] = exhaustedIntervalEntry as [number, any];
const exhaustedHostTimerId = exhaustedIntervalRecord.hostId as number;
const exhaustedHostCallback = timers.get(exhaustedHostTimerId)!.callback;
const exhaustedCallbackPointer = exhaustedIntervalRecord.callback.pointer as number;
assert.equal(runtimeInternals.functionTokens.has(exhaustedCallbackPointer), true,
  'the interval retains its Lua callback before firing');
exhaustedHostCallback();
assert.equal(errors.length, intervalErrorCount + 1, 'quota exhaustion reports exactly one callback error');
assert.match(String(errors.at(-1)?.error), /Lua instruction budget exceeded/);
assert.equal(runtimeInternals.timers.has(exhaustedIntervalId), false,
  'an over-budget interval is removed from runtime timer bookkeeping');
assert.equal(timers.has(exhaustedHostTimerId), false, 'an over-budget interval is cancelled in the host');
assert.equal(runtimeInternals.functionTokens.has(exhaustedCallbackPointer), false,
  'cancelling the interval releases its retained Lua callback reference');
exhaustedHostCallback();
assert.equal(errors.length, intervalErrorCount + 1, 'a captured host callback is inert after cancellation');

assert.equal(await runtime.execute(`
  ordinary_error_interval = setInterval(function() error("ordinary interval failure") end, 1)
`, 'ordinary-error-interval.lua'), true);
const ordinaryIntervalEntry = [...runtimeInternals.timers.entries()]
  .find(([, record]: [number, any]) => record.kind === 'interval');
assert.ok(ordinaryIntervalEntry, 'the ordinary-error test registered an interval');
const [ordinaryIntervalId, ordinaryIntervalRecord] = ordinaryIntervalEntry as [number, any];
const ordinaryHostTimerId = ordinaryIntervalRecord.hostId as number;
const ordinaryHostCallback = timers.get(ordinaryHostTimerId)!.callback;
const ordinaryErrorCount = errors.length;
ordinaryHostCallback();
assert.equal(errors.length, ordinaryErrorCount + 1, 'an ordinary callback error is reported');
assert.match(String(errors.at(-1)?.error), /ordinary interval failure/);
assert.equal(runtimeInternals.timers.has(ordinaryIntervalId), true,
  'ordinary Lua errors do not cancel a repeating interval');
assert.equal(timers.has(ordinaryHostTimerId), true, 'ordinary errors leave the host interval scheduled');
assert.equal(await runtime.execute('clearInterval(ordinary_error_interval)', 'ordinary-error-interval-clear.lua'), true);
assert.equal(runtimeInternals.timers.has(ordinaryIntervalId), false);
assert.equal(timers.has(ordinaryHostTimerId), false);

const callbackFunctionTokensBeforeQuota = runtimeInternals.functionTokens.size;
assert.equal(await runtime.execute(`
  callback_timer_handles = {}
  callback_timer_functions = {}
  for index = 1, 1022 do
    callback_timer_functions[index] = function() end
    callback_timer_handles[index] = setTimeout(callback_timer_functions[index], 60000)
  end
  callback_timer_functions[1023] = function() end
  callback_timer_handles[1023] = setInterval(callback_timer_functions[1023], 60000)
  callback_timer_functions[1024] = function() end
  callback_timer_handles[1024] = requestAnimationFrame(callback_timer_functions[1024])
  local timeoutOk, timeoutReason = pcall(function() setTimeout(function() end, 0) end)
  local intervalOk, intervalReason = pcall(function() setInterval(function() end, 1) end)
  local rafOk, rafReason = pcall(function() requestAnimationFrame(function() end) end)
  assert(not timeoutOk and tostring(timeoutReason):find("1024 active timers", 1, true))
  assert(not intervalOk and tostring(intervalReason):find("1024 active timers", 1, true))
  assert(not rafOk and tostring(rafReason):find("1024 active timers", 1, true))
`, 'callback-timer-limit.lua'), true, errors.map((entry) => String(entry.error)).join('\n'));
assert.equal(runtimeInternals.timers.size, 1024, 'the timer quota counts timeout, interval, and rAF together');
assert.equal(timers.size, 1024, 'rejected callback timers are not scheduled in the host');
assert.equal(runtimeInternals.functionTokens.size, callbackFunctionTokensBeforeQuota + 1024,
  'rejected callback timers do not retain additional function references');
runNextTimer();
assert.equal(runtimeInternals.timers.size, 1023, 'a fired timeout releases its callback timer slot');
assert.equal(await runtime.execute('callback_timer_handles[1025] = setTimeout(function() end, 60000)', 'callback-timer-after-fire.lua'), true);
assert.equal(runtimeInternals.timers.size, 1024, 'a fired timeout slot can be reused');
assert.equal(await runtime.execute(`
  clearTimeout(callback_timer_handles[2])
  clearInterval(callback_timer_handles[1023])
  cancelAnimationFrame(callback_timer_handles[1024])
`, 'callback-timer-clear-cancel.lua'), true);
assert.equal(runtimeInternals.timers.size, 1021, 'clear and cancel release callback timer slots');
assert.equal(await runtime.execute(`
  callback_timer_handles[1026] = setInterval(function() end, 60000)
  callback_timer_handles[1027] = requestAnimationFrame(function() end)
  callback_timer_handles[1028] = setTimeout(function() end, 60000)
`, 'callback-timer-after-clear-cancel.lua'), true);
assert.equal(runtimeInternals.timers.size, 1024, 'released slots can be reused across timer kinds');
assert.equal(timers.size, 1024);

const listenerLimit = 4096;
const listenersBeforeQuota = runtimeInternals.listenerRecords.size;
const functionTokensBeforeAttachFailure = runtimeInternals.functionTokens.size;
const originalButtonAddEventListener = button.addEventListener;
button.addEventListener = (() => { throw new Error('simulated DOM listener registration failure'); }) as typeof button.addEventListener;
try {
  assert.equal(await runtime.execute(`
    local callback = function() end
    local ok, reason = pcall(function()
      document:getElementById("go"):addEventListener("listener-attach-failure", callback)
    end)
    assert(not ok and string.find(tostring(reason), "simulated DOM listener registration failure", 1, true))
  `, 'listener-attach-failure.lua'), true);
} finally {
  button.addEventListener = originalButtonAddEventListener;
}
assert.equal(runtimeInternals.listenerRecords.size, listenersBeforeQuota,
  'a failed DOM listener registration rolls back its listener record');
assert.equal(runtimeInternals.functionTokens.size, functionTokensBeforeAttachFailure,
  'a failed DOM listener registration releases its callback reference');

assert.equal(await runtime.execute(`
  listener_quota_calls = 0
  listener_quota_callback = function()
    listener_quota_calls = listener_quota_calls + 1
    button.textContent = "listener-quota-fired"
  end
  document:getElementById("go"):addEventListener("listener-quota-dom-seed", listener_quota_callback)
`, 'listener-quota-seed.lua'), true);
const listenerQuotaSeed = [...runtimeInternals.listenerRecords]
  .find((record: any) => record.type === 'listener-quota-dom-seed');
assert.ok(listenerQuotaSeed, 'the Lua DOM listener is tracked by the runtime');
const listenerQuotaCallback = listenerQuotaSeed.callback;
const listenerQuotaFillerStart = runtimeInternals.listenerRecords.size;
for (let index = 0; runtimeInternals.listenerRecords.size < listenerLimit; index++) {
  runtime.addEventListener(runtime.windowFacade, `listener-quota-filler-${index}`, listenerQuotaCallback, false);
}
assert.equal(runtimeInternals.listenerRecords.size, listenerLimit,
  'Lua DOM and window listeners share one per-runtime quota');
const callbackRetainedUsesAtLimit = listenerQuotaCallback.retainedUses;
assert.equal(await runtime.execute(`
  document:getElementById("go"):addEventListener("listener-quota-dom-seed", listener_quota_callback)
`, 'listener-quota-dedupe.lua'), true,
  'a duplicate listener remains a no-op when the runtime is at its limit');
assert.equal(runtimeInternals.listenerRecords.size, listenerLimit, 'deduplicated listeners do not consume another slot');
assert.equal(listenerQuotaCallback.retainedUses, callbackRetainedUsesAtLimit,
  'deduplicated listeners do not retain another callback reference');

const functionTokensBeforeListenerOverflow = runtimeInternals.functionTokens.size;
assert.equal(await runtime.execute(`
  local excess = function() end
  local ok, reason = pcall(function() window:addEventListener("listener-quota-overflow", excess) end)
  assert(not ok and string.find(tostring(reason), "4096 active listeners", 1, true))
`, 'listener-quota-overflow.lua'), true);
assert.equal(runtimeInternals.listenerRecords.size, listenerLimit, 'an excess listener is rejected without a record');
assert.equal(runtimeInternals.functionTokens.size, functionTokensBeforeListenerOverflow,
  'an excess listener does not retain its Lua callback');

const firstFillerType = `listener-quota-filler-${listenerQuotaFillerStart}`;
assert.equal(await runtime.execute(
  `window:removeEventListener("${firstFillerType}", listener_quota_callback)`,
  'listener-quota-remove.lua',
), true);
assert.equal(runtimeInternals.listenerRecords.size, listenerLimit - 1, 'removeEventListener frees a listener slot');
assert.equal(await runtime.execute(
  'window:addEventListener("listener-quota-after-remove", listener_quota_callback)',
  'listener-quota-after-remove.lua',
), true);
assert.equal(runtimeInternals.listenerRecords.size, listenerLimit, 'a removed listener slot can be reused');

const secondFillerType = `listener-quota-filler-${listenerQuotaFillerStart + 1}`;
assert.equal(await runtime.execute(
  `window:removeEventListener("${secondFillerType}", listener_quota_callback)`,
  'listener-quota-once-free-slot.lua',
), true);
assert.equal(await runtime.execute(
  'window:addEventListener("listener-quota-once", listener_quota_callback, { once = true })',
  'listener-quota-once.lua',
), true);
assert.equal(runtimeInternals.listenerRecords.size, listenerLimit, 'a once listener can use a freed slot');
runtime.dispatchWindowEvent(new EngineEvent('listener-quota-once'));
assert.equal(runtimeInternals.listenerRecords.size, listenerLimit - 1, 'a once listener releases its slot after delivery');
assert.equal(await runtime.execute('assert(listener_quota_calls == 1)', 'listener-quota-once-called.lua'), true);
assert.equal(await runtime.execute(
  'window:addEventListener("listener-quota-after-once", listener_quota_callback)',
  'listener-quota-after-once.lua',
), true);
assert.equal(runtimeInternals.listenerRecords.size, listenerLimit, 'a once listener slot can be reused');

const buttonBeforeListenerDisposal = button.textContent;
const queuedBeforeRuntimeDisposal: Array<{ callback: () => void; onDiscard?: () => void }> = [];
const originalDisposeQueueEnqueue = engine.enqueuePlatformMicrotask;
engine.enqueuePlatformMicrotask = (callback: () => void, _owner: object, onDiscard?: () => void) => {
  queuedBeforeRuntimeDisposal.push({ callback, onDiscard });
  return true;
};
assert.equal(await runtime.execute('queueMicrotask(function() print("after-dispose") end)',
  'queue-microtask-runtime-dispose.lua'), true);
assert.equal(runtimeInternals.pendingMicrotasks.size, 1);
runtime.dispose();
if (originalDisposeQueueEnqueue === undefined) delete engine.enqueuePlatformMicrotask;
else engine.enqueuePlatformMicrotask = originalDisposeQueueEnqueue;
assert.equal(runtimeInternals.pendingMicrotasks.size, 0, 'runtime disposal releases queued microtasks');
queuedBeforeRuntimeDisposal[0]?.callback();
assert.equal(runtimeInternals.listenerRecords.size, 0, 'runtime disposal releases all DOM and window listener records');
assert.equal(runtimeInternals.tasks.size, 0, 'runtime disposal releases all active task records');
assert.equal(runtimeInternals.timers.size, 0, 'runtime disposal releases all callback timer slots');
assert.equal(runtimeInternals.functionTokens.size, 0, 'runtime disposal releases retained Lua callback references');
assert.equal(runtimeInternals.objectsByHandle.size, 0, 'runtime disposal releases all DOM handles');
assert.equal(runtimeInternals.objectHandleReferences.size, 0, 'runtime disposal clears DOM handle reference counts');
dispatchEvent(button, new EngineEvent('listener-quota-dom-seed'));
assert.equal(button.textContent, buttonBeforeListenerDisposal, 'disposal detaches Lua listeners on DOM targets');
assert.equal(disposedSignal?.aborted, true, 'runtime disposal aborts outstanding host requests');
resolveDisposedFetch?.({
  status: 200, ok: true, url: 'https://aurora.test/dispose', body: null,
  statusText: 'OK', headers: new Headers(), arrayBuffer: async () => new TextEncoder().encode('stale-resumed').buffer,
} as Response);
for (let turn = 0; turn < 8; turn++) await Promise.resolve();
assert.equal(button.textContent, 'still-before-late-response', 'a fetch resolving after disposal cannot resume its Lua task');
globalThis.fetch = originalFetch;
assert.equal(timers.size, 0, 'dispose cancels runtime-owned timers');
assert.equal(await runtime.execute('error("disposed")', 'after-dispose.lua'), false);
assert.equal(logs.length, 0);

const replacementRuntime = await LuaScriptRuntime.create(engine);
activeRuntime = replacementRuntime;
assert.equal(await replacementRuntime.execute('replacement_timer = setTimeout(function() end, 60000)', 'replacement-timer.lua'), true);
assert.equal((replacementRuntime as any).timers.size, 1, 'a new runtime receives its own timer quota');
replacementRuntime.dispose();
assert.equal((replacementRuntime as any).timers.size, 0);
assert.equal(timers.size, 0, 'disposing the replacement runtime clears its host timer');

console.log('Lua runtime: official Wasm VM, bindings and resource guards passed');
