import type { RenderEngine } from '../engine/engine';

type Preference = 'auto' | 'light' | 'dark';
const storageKey = 'aurora-guest-color-scheme';
const normalize = (value: string | null): Preference => value === 'light' || value === 'dark' ? value : 'auto';

export function installGuestColorScheme(engine: RenderEngine) {
  const select = document.querySelector<HTMLSelectElement>('#guest-color-scheme');
  if (!select) return;
  const reference = document.querySelector<HTMLIFrameElement>('#reference-frame');
  let preference: Preference = 'auto';
  try { preference = normalize(localStorage.getItem(storageKey)); } catch { /* optional persistence */ }
  const host = window.matchMedia('(prefers-color-scheme: dark)');
  const reflect = () => {
    const dark = preference === 'dark' || preference === 'auto' && host.matches;
    select.options[0].text = 'Automático (' + (host.matches ? 'oscuro' : 'claro') + ')';
    // This is an embedding hint only. It neither rewrites reference documents
    // nor supplies site cookies. Safari may ignore the per-iframe preference.
    if (reference) reference.style.colorScheme = dark ? 'dark' : 'light';
    select.value = preference;
  };
  const apply = (choice: Preference) => {
    preference = choice;
    engine.setColorSchemePreference(choice);
    reflect();
  };
  select.addEventListener('change', () => {
    apply(normalize(select.value));
    try {
      if (preference === 'auto') localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, preference);
    } catch { /* the live choice works even with storage disabled */ }
  });
  if (host.addEventListener) host.addEventListener('change', reflect);
  else host.addListener(reflect);
  window.addEventListener('storage', event => {
    if (event.key === storageKey || event.key === null) apply(normalize(event.newValue));
  });
  apply(preference);
}
