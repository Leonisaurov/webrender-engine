import { strict as assert } from 'node:assert';
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pw from './cdp.mjs';

const profiles = () => new Set(readdirSync(tmpdir()).filter(name => name.startsWith('aurora-cdp-')));
const before = profiles();
const assertProfilesRestored = (label) => {
  const leaked = [...profiles()].filter(name => !before.has(name));
  assert.deepEqual(leaked, [], `${label}: quedaron perfiles Chromium: ${leaked.join(', ')}`);
};
const isLivePid = (pid) => {
  if (process.platform === 'linux') {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
      const closeParen = stat.lastIndexOf(')');
      const state = stat.slice(closeParen + 2).trim().split(/\s+/)[0];
      return state !== 'Z' && state !== 'X';
    } catch (error) {
      if (error.code === 'ENOENT') return false;
      throw error;
    }
  }
  try { process.kill(pid, 0); return true; }
  catch (error) { if (error.code === 'ESRCH') return false; throw error; }
};

// Normal shutdown, multiple targets, repeated browser lifetimes, and idempotent close.
for (const pageCount of [1, 3, 2]) {
  const browser = await pw.chromium.launch();
  try {
    for (let i = 0; i < pageCount; i += 1) await browser.newPage();
  } finally {
    await browser.close();
  }
  await browser.close();
  assertProfilesRestored(`normal launch with ${pageCount} pages`);
}
console.log('PASS CDP repeated launches close all page targets and remove each profile');

// A failed test must still shut down Chromium without replacing the test error.
await assert.rejects(async () => {
  const browser = await pw.chromium.launch();
  try {
    await browser.newPage();
    throw new Error('intentional test-body failure');
  } finally {
    await browser.close();
  }
}, /intentional test-body failure/);
assertProfilesRestored('shutdown after test failure');
console.log('PASS CDP shutdown after a test-body failure');

// Spawn errors and immediate child exits must both release their allocated profile.
await assert.rejects(
  pw.chromium.launch({ executablePath: join(tmpdir(), 'missing-aurora-chromium') }),
  /ENOENT|spawn/i,
);
assertProfilesRestored('spawn failure');

if (process.platform !== 'win32') {
  await assert.rejects(
    pw.chromium.launch({ executablePath: '/bin/false', startupTimeoutMs: 1000 }),
    /Chromium terminó con código|DevTools/,
  );
  assertProfilesRestored('early browser exit');
  console.log('PASS CDP startup cleanup after spawn error and early process exit');
}

// A fake Chromium wrapper and descendant ignore SIGTERM. Timeout cleanup must
// escalate to SIGKILL, verify the owned process group is gone, and only then
// remove its user-data directory.
if (process.platform === 'linux') {
  const fixtureDir = mkdtempSync(join(tmpdir(), 'aurora-fixture-'));
  const pidFile = join(fixtureDir, 'child.pid');
  const wrapper = join(fixtureDir, 'stubborn-chromium');
  const script = [
    '#!/bin/sh',
    "trap '' TERM",
    "( trap '' TERM; exec /bin/sleep 60 ) &",
    `echo $! > '${pidFile}'`,
    'wait',
    '',
  ].join('\n');
  try {
    writeFileSync(wrapper, script);
    chmodSync(wrapper, 0o700);
    const failure = await pw.chromium.launch({ executablePath: wrapper, startupTimeoutMs: 300 })
      .then(() => null, error => error);
    assert(failure, 'stubborn Chromium wrapper unexpectedly exposed DevTools');
    assert.match(failure.errors?.[0]?.message ?? failure.message, /DevTools/);
    assert(existsSync(pidFile), 'stubborn child did not start before startup timeout');
    const childPid = Number(readFileSync(pidFile, 'utf8').trim());
    assert(childPid > 0, 'stubborn child PID was not recorded');
    assert.equal(isLivePid(childPid), false, `stubborn Chromium child ${childPid} survived shutdown`);
    assertProfilesRestored('forced process-group termination');
    console.log('PASS CDP timeout escalates TERM to KILL and verifies descendant termination');
  } finally {
    rmSync(fixtureDir, { recursive: true, force: true });
  }
}

assertProfilesRestored('final CDP shutdown suite');
console.log('PASS CDP shutdown lifecycle suite');
