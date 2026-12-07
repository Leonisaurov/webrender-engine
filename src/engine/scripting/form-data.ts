import { ELEMENT_NODE, type Element } from '../dom/nodes';

export type FormDataEntry = [string, string];
export const MAX_FORM_DATA_ENTRIES = 4096;
export const MAX_FORM_DATA_BYTES = 4 * 1024 * 1024;

export interface FormDataCollectionLimits {
  maxEntries?: number;
  maxBytes?: number;
  maxVisitedNodes?: number;
}

function utf8BytesAtMost(value: string, maximumBytes: number): number | null {
  let bytes = 0;
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code <= 0x7f) bytes++;
    else if (code <= 0x7ff) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index++;
      } else bytes += 3;
    } else bytes += 3;
    if (bytes > maximumBytes) return null;
  }
  return bytes;
}

export function formDataEntryByteLength([name, value]: FormDataEntry): number {
  return (utf8BytesAtMost(name, Number.MAX_SAFE_INTEGER) ?? 0)
    + (utf8BytesAtMost(value, Number.MAX_SAFE_INTEGER) ?? 0);
}

/** Shared successful-control extraction for the JS and Lua FormData bindings. */
export function collectFormDataEntries(
  form: Element | null | undefined,
  limits: FormDataCollectionLimits = {},
): FormDataEntry[] {
  if (!form || form.tagName !== 'form') return [];

  const entries: FormDataEntry[] = [];
  let usedBytes = 0;
  const append = (name: string, value: string): void => {
    if (limits.maxEntries !== undefined && entries.length >= limits.maxEntries) {
      throw new Error(`FormData exceeds the ${limits.maxEntries}-entry limit`);
    }
    if (limits.maxBytes !== undefined) {
      const remainingBytes = limits.maxBytes - usedBytes;
      const nameBytes = utf8BytesAtMost(name, remainingBytes);
      const valueBytes = nameBytes === null ? null : utf8BytesAtMost(value, remainingBytes - nameBytes);
      if (nameBytes === null || valueBytes === null) {
        throw new Error(`FormData exceeds the ${limits.maxBytes}-byte limit`);
      }
      usedBytes += nameBytes + valueBytes;
    }
    entries.push([name, value]);
  };

  for (const node of form.descendants(limits.maxVisitedNodes)) {
    if (node.nodeType !== ELEMENT_NODE) continue;
    const control = node as Element;
    if (!['input', 'select', 'textarea'].includes(control.tagName)) continue;
    const name = control.getAttribute('name');
    if (!name || control.disabled) continue;
    const type = (control.getAttribute('type') ?? '').toLowerCase();
    if (type === 'submit' || type === 'button' || type === 'reset' || type === 'image') continue;
    if (type === 'checkbox' || type === 'radio') {
      if (!control.checked) continue;
      append(name, control.value || 'on');
      continue;
    }
    append(name, String(control.value ?? ''));
  }
  return entries;
}
