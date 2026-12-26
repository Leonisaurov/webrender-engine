import { strict as assert } from 'node:assert';
import { readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pw from './cdp.mjs';

const profiles = () => new Set(readdirSync(tmpdir()).filter(name => name.startsWith('aurora-cdp-')));
const before = profiles();
const browser = await pw.chromium.launch();

try {
  await browser.newPage();
  await browser.newPage();
  await browser.newPage();
} finally {
  await browser.close();
}

// Close is idempotent and the temporary profile is removed only after all
// Chromium processes have exited. A leaked descendant keeps the profile open.
await browser.close();
const leaked = [...profiles()].filter(name => !before.has(name));
assert.deepEqual(leaked, [], `Quedaron perfiles Chromium abiertos: ${leaked.join(', ')}`);
console.log('PASS CDP closes all Chromium targets/processes before removing its profile');
