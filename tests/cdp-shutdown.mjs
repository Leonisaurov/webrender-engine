import { strict as assert } from 'node:assert';
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pw, { launch as launchChromium, launchForTests } from './cdp.mjs';

const profiles = () => new Set(readdirSync(tmpdir()).filter(name => name.startsWith('aurora-cdp-')));
const processGroupMembers = (groupId) => {
  if (process.platform !== 'linux') return [];
  return readdirSync('/proc').filter(name => /^\d+$/.test(name)).flatMap(pid => {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
      const fields = stat.slice(stat.lastIndexOf(')') + 2).trim().split(/\s+/);
      return Number(fields[2]) === groupId && !['Z', 'X'].includes(fields[0]) ? [Number(pid)] : [];
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ESRCH') return [];
      throw error;
    }
  });
};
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
// Two concurrent instances must own distinct profiles; closing one must not
// remove or terminate the other instance's resources.
const concurrentBefore = profiles();
const first = await pw.chromium.launch();
const second = await pw.chromium.launch();
const concurrentProfiles = [...profiles()].filter(name => !concurrentBefore.has(name));
assert.equal(concurrentProfiles.length, 2, 'two browser instances did not get distinct profiles');
await first.close();
const afterFirstClose = [...profiles()].filter(name => concurrentProfiles.includes(name));
assert.equal(afterFirstClose.length, 1, 'closing one browser removed more than its own profile');
await second.close();
assertProfilesRestored('concurrent instance isolation');
console.log('PASS CDP repeated and concurrent launches own independent profiles');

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

  // A root Chromium process can exit while an owned child keeps inherited
  // stdout/stderr handles open. The ChildProcess `close` event must not be
  // assumed until the complete process group is gone.
  const rootExitDir = mkdtempSync(join(tmpdir(), 'aurora-root-exit-'));
  const rootExit = join(rootExitDir, 'root-exit-chromium');
  const rootPidFile = join(rootExitDir, 'root.pid');
  const childPidFile = join(rootExitDir, 'child.pid');
  try {
    writeFileSync(rootExit, [
      '#!/bin/sh',
      `echo $$ > '${rootPidFile}'`,
      '( exec /bin/sleep 60 ) &',
      `echo $! > '${childPidFile}'`,
      'exit 0',
      '',
    ].join('\n'));
    chmodSync(rootExit, 0o700);
    await assert.rejects(
      launchChromium({ executablePath: rootExit, startupTimeoutMs: 1000 }),
      /Chromium terminó con código|DevTools/,
    );
    const rootPid = Number(readFileSync(rootPidFile, 'utf8').trim());
    const childPid = Number(readFileSync(childPidFile, 'utf8').trim());
    assert(rootPid > 0 && childPid > 0, 'root-exit process identifiers were not recorded');
    assert.equal(isLivePid(childPid), false, `descendant ${childPid} survived after root exit`);
    assert.deepEqual(processGroupMembers(rootPid), [], `process group ${rootPid} survived after root exit`);
    assertProfilesRestored('root exit with inherited stdio descendant');
  } finally {
    rmSync(rootExitDir, { recursive: true, force: true });
  }

  // spawn() can also throw synchronously for invalid arguments. The profile
  // exists before spawn, so that path must remove it without a ChildProcess.
  await assert.rejects(
    launchChromium({ executablePath: {} }),
    /ERR_INVALID_ARG_TYPE|The \"file\" argument|path must be/i,
  );
  assertProfilesRestored('synchronous spawn failure');

  // The browser process may emit a DevTools URL and then fail while the CDP
  // WebSocket is being established. This exercises partially initialized startup.
  const partialDir = mkdtempSync(join(tmpdir(), 'aurora-partial-startup-'));
  const partial = join(partialDir, 'partial-chromium');
  try {
    writeFileSync(partial, [
      '#!/bin/sh',
      'echo \\"DevTools listening on ws://127.0.0.1:1/devtools/browser/partial\\" >&2',
      'exec /bin/sleep 60',
      '',
    ].join('\n'));
    chmodSync(partial, 0o700);
    await assert.rejects(launchChromium({ executablePath: partial }), /ECONNREFUSED|WebSocket|fetch failed/i);
    assertProfilesRestored('partial WebSocket startup failure');
  } finally {
    rmSync(partialDir, { recursive: true, force: true });
  }
  console.log('PASS CDP startup cleanup after spawn, early-exit and partial-connect failures');
}

// A fake Chromium wrapper and descendant ignore SIGTERM. Timeout cleanup must
// escalate to SIGKILL, verify the owned process group is gone, and only then
// remove its user-data directory.
if (process.platform === 'linux') {
  const fixtureDir = mkdtempSync(join(tmpdir(), 'aurora-fixture-'));
  const pidFile = join(fixtureDir, 'child.pid');
  const rootPidFile = join(fixtureDir, 'root.pid');
  const wrapper = join(fixtureDir, 'stubborn-chromium');
  const script = [
    '#!/bin/sh',
    `echo $$ > '${rootPidFile}'`,
    "trap '' TERM",
    "( trap '' TERM; exec /bin/sleep 60 ) &",
    `echo $! > '${pidFile}'`,
    'wait',
    '',
  ].join('\n');
  try {
    writeFileSync(wrapper, script);
    chmodSync(wrapper, 0o700);
    let sawKnownLiveChild = false;
    const failure = await launchForTests(
      { executablePath: wrapper, startupTimeoutMs: 300 },
      { inspectProcessGroup: (groupId) => {
        const members = processGroupMembers(groupId);
        const childPid = existsSync(pidFile) ? Number(readFileSync(pidFile, 'utf8').trim()) : 0;
        if (childPid > 0 && members.includes(childPid)) sawKnownLiveChild = true;
        return members.map(pid => ({ pid, state: 'live' }));
      } },
    )
      .then(() => null, error => error);
    assert(failure, 'stubborn Chromium wrapper unexpectedly exposed DevTools');
    assert.match(failure.errors?.[0]?.message ?? failure.message, /DevTools/);
    assert(existsSync(pidFile), 'stubborn child did not start before startup timeout');
    const childPid = Number(readFileSync(pidFile, 'utf8').trim());
    const rootPid = Number(readFileSync(rootPidFile, 'utf8').trim());
    assert(childPid > 0 && rootPid > 0, 'stubborn process PIDs were not recorded');
    assert.equal(sawKnownLiveChild, true, 'process-group inspector did not see the known live owned child before shutdown');
    assert.equal(isLivePid(childPid), false, `stubborn Chromium child ${childPid} survived shutdown`);
    assert.deepEqual(processGroupMembers(rootPid), [], `Chromium process group ${rootPid} still contains live members after shutdown`);
    assertProfilesRestored('forced process-group termination');
    console.log('PASS CDP timeout escalates TERM to KILL and verifies descendant termination');
  } finally {
    rmSync(fixtureDir, { recursive: true, force: true });
  }
}

// Simulate a process-group inspector that cannot verify termination even
// after SIGKILL. launch() must return an actionable diagnostic and retain the
// exact profile path; the test removes it only after asserting that guarantee.
if (process.platform === 'linux') {
  const unverified = await launchForTests(
    { executablePath: '/bin/false', startupTimeoutMs: 1000 },
    {
      inspectProcessGroup: () => [{ pid: 424242, state: 'unverified-test-member' }],
      timeouts: { groupGraceMs: 20, groupTermMs: 20, groupKillMs: 20, rootCloseMs: 500 },
    },
  ).then(() => null, error => error);
  assert(unverified instanceof AggregateError, 'unverified shutdown did not produce an aggregate diagnostic');
  assert.match(unverified.errors?.[0]?.message ?? '', /Chromium terminó con código|DevTools/);
  assert.match(unverified.errors?.[1]?.message ?? '', /survived SIGKILL/);
  const retainedPath = unverified.message.match(/Profile retained at (\/[^\s]+)/)?.[1];
  assert(retainedPath, `profile path missing from diagnostic: ${unverified.message}`);
  assert(existsSync(retainedPath), `profile was deleted despite unverified process termination: ${retainedPath}`);
  rmSync(retainedPath, { recursive: true, force: false });
  console.log('PASS CDP preserves profile and reports exact path when process termination is unverified');
}

assertProfilesRestored('final CDP shutdown suite');
console.log('PASS CDP shutdown lifecycle suite');
