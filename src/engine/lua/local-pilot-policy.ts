// Explicit, fail-closed local Lua capability. This is a subset of existing
// AURORA_WEB_IDL implementation names; it does not add language-specific DOM semantics.
const allowed = {
  get: new Set(['Element.classList', 'DOMTokenList.length', 'DOMTokenList.value', 'Node.textContent', 'Event.type', 'Event.target']),
  set: new Set(['Node.textContent']),
  call: new Set(['Document.getElementById', 'Document.querySelector', 'Element.querySelector', 'EventTarget.addEventListener', 'EventTarget.removeEventListener', 'DOMTokenList.item', 'DOMTokenList.contains', 'DOMTokenList.add', 'DOMTokenList.remove', 'DOMTokenList.toggle', 'DOMTokenList.replace', 'Event.preventDefault']),
};
export function allowsLocalLuaPilotMember(name: string, mode: keyof typeof allowed): boolean {
  return allowed[mode].has(name);
}
