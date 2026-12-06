import type { Element } from '../dom/nodes';

export type FormDataEntry = [string, string];

/** Shared successful-control extraction for the JS and Lua FormData bindings. */
export function collectFormDataEntries(form: Element | null | undefined): FormDataEntry[] {
  if (!form || form.tagName !== 'form') return [];

  const entries: FormDataEntry[] = [];
  for (const control of form.querySelectorAll('input,select,textarea')) {
    const name = control.getAttribute('name');
    if (!name || control.disabled) continue;
    const type = (control.getAttribute('type') ?? '').toLowerCase();
    if (type === 'submit' || type === 'button' || type === 'reset' || type === 'image') continue;
    if (type === 'checkbox' || type === 'radio') {
      if (!control.checked) continue;
      entries.push([name, control.value || 'on']);
      continue;
    }
    entries.push([name, String(control.value ?? '')]);
  }
  return entries;
}
