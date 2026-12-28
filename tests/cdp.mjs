// Cliente CDP mínimo sobre el WebSocket nativo de Node.
// Sustituye a Playwright en las pruebas: lanza Chromium headless con
// --remote-debugging-port y habla el protocolo directamente.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME_CANDIDATES = [
  process.env.CHROMIUM_PATH,
  '/usr/bin/chromium-headless-shell',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
].filter(Boolean);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function listProcessGroupMembers(processGroupId) {
  if (process.platform === 'win32') return [];

  // Linux lets us distinguish live descendants from reaped/unreaped zombies.
  // Zombies cannot hold profile files open, so they do not block safe cleanup.
  if (process.platform === 'linux' && existsSync('/proc')) {
    const members = [];
    for (const entry of readdirSync('/proc')) {
      if (!/^\d+$/.test(entry)) continue;
      try {
        const stat = readFileSync(`/proc/${entry}/stat`, 'utf8');
        const closeParen = stat.lastIndexOf(')');
        if (closeParen < 0) continue;
        const fields = stat.slice(closeParen + 2).trim().split(/\s+/);
        const state = fields[0];
        const group = Number(fields[2]);
        if (group === processGroupId && state !== 'Z' && state !== 'X') {
          members.push({ pid: Number(entry), state });
        }
      } catch (error) {
        // A process can disappear while /proc is scanned. Permission failures
        // are different: they make ownership unverifiable and must fail closed.
        if (error.code !== 'ENOENT' && error.code !== 'ESRCH') throw error;
      }
    }
    return members;
  }

  try {
    process.kill(-processGroupId, 0);
    return [{ pid: processGroupId, state: 'unknown' }];
  } catch (error) {
    if (error.code === 'ESRCH') return [];
    if (error.code === 'EPERM') return [{ pid: processGroupId, state: 'unknown' }];
    throw error;
  }
}

function runPowerShellJson(script) {
  const output = execFileSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  if (!output) return [];
  const parsed = JSON.parse(output);
  return Array.isArray(parsed) ? parsed : [parsed];
}
function captureWindowsProcessTree(rootPid) {
  const script = [
    "$ErrorActionPreference = 'Stop'", '$all = @(Get-CimInstance Win32_Process)',
    "$owned = New-Object 'System.Collections.Generic.HashSet[uint32]'",
    `[void]$owned.Add([uint32]${rootPid})`, '$changed = $true', 'while ($changed) {',
    '  $changed = $false', '  foreach ($item in $all) {',
    '    if ($owned.Contains([uint32]$item.ParentProcessId) -and $owned.Add([uint32]$item.ProcessId)) { $changed = $true }',
    '  }', '}',
    '$items = @($all | Where-Object { $owned.Contains([uint32]$_.ProcessId) } | ForEach-Object { [pscustomobject]@{ pid=[uint32]$_.ProcessId; created=$_.CreationDate.ToUniversalTime().Ticks } })',
    'ConvertTo-Json -InputObject $items -Compress',
  ].join('; ');
  const tree = runPowerShellJson(script);
  if (!tree.some((entry) => Number(entry.pid) === rootPid)) throw new Error(`Could not snapshot Chromium PID ${rootPid} and its descendants before shutdown`);
  return tree.map((entry) => ({ pid: Number(entry.pid), created: String(entry.created) }));
}
function isWindowsProcessInstanceAlive(instance) {
  const script = [
    "$ErrorActionPreference = 'Stop'", '$all = @(Get-CimInstance Win32_Process)',
    `$item = $all | Where-Object { [uint32]$_.ProcessId -eq [uint32]${instance.pid} } | Select-Object -First 1`,
    `if ($null -ne $item -and $item.CreationDate.ToUniversalTime().Ticks -eq [long]${instance.created}) { 'true' } else { 'false' }`,
  ].join('; ');
  const result = execFileSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  if (result !== 'true' && result !== 'false') throw new Error(`Could not verify Windows process ${instance.pid}: ${result}`);
  return result === 'true';
}
function terminateWindowsProcessInstance(instance) {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    `$item = Get-CimInstance Win32_Process -Filter 'ProcessId = ${instance.pid}'`,
    `if ($null -ne $item -and $item.CreationDate.ToUniversalTime().Ticks -eq [long]${instance.created}) { Stop-Process -Id ${instance.pid} -Force -ErrorAction Stop; 'terminated' } else { 'already-exited' }`,
  ].join('; ');
  const result = execFileSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  if (result !== 'terminated' && result !== 'already-exited') throw new Error(`Could not terminate owned Windows process ${instance.pid}: ${result}`);
}
function signalOwnedTree(proc, signal) {
  if (!proc.pid) return;
  if (process.platform === 'win32') {
    // taskkill /T includes Chromium's renderer and GPU children. Do not mask
    // an unexpected taskkill failure; the caller will retain the profile.
    try {
      execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
    } catch (error) {
      if (proc.exitCode === null && proc.signalCode === null) throw error;
    }
    return;
  }

  try {
    process.kill(-proc.pid, signal);
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
}

function trackProcessLifecycle(proc) {
  const lifecycle = { closed: false, code: null, signal: null };
  lifecycle.closePromise = new Promise((resolve) => {
    proc.once('close', (code, signal) => { lifecycle.closed = true; lifecycle.code = code; lifecycle.signal = signal; resolve(lifecycle); });
  });
  return lifecycle;
}
async function stopChromium(proc, lifecycle, options = {}) {
  const processGroupId = proc.pid;
  const gracefulSignal = options.signal ?? 'SIGTERM';
  const inspectProcessGroup = options.inspectProcessGroup ?? listProcessGroupMembers;
  const timeouts = { groupGraceMs: options.timeouts?.groupGraceMs ?? 750, groupTermMs: options.timeouts?.groupTermMs ?? 750, groupKillMs: options.timeouts?.groupKillMs ?? 1500, rootCloseMs: options.timeouts?.rootCloseMs ?? 1000 };
  const waitForRootClose = async (timeoutMs) => {
    if (lifecycle.closed) return true;
    let timer;
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(false), timeoutMs); });
    const closed = await Promise.race([lifecycle.closePromise.then(() => true), timeout]);
    clearTimeout(timer);
    return closed;
  };
  const members = () => processGroupId ? inspectProcessGroup(processGroupId) : [];
  const waitForGroupExit = async (timeoutMs) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (members().length === 0) return true;
      await new Promise((resolve) => setTimeout(resolve, Math.min(20, deadline - Date.now())));
    }
    return members().length === 0;
  };
  if (!processGroupId) {
    if (await waitForRootClose(timeouts.rootCloseMs)) return;
    throw new Error('Chromium spawn failed without a PID and its ChildProcess handle did not close');
  }
  if (process.platform === 'win32') {
    if (!lifecycle.windowsTreeSnapshot?.length) throw new Error(`Cannot verify the Chromium process tree for PID ${processGroupId}; profile must be retained`);
    for (const instance of [...lifecycle.windowsTreeSnapshot].reverse()) {
      if (isWindowsProcessInstanceAlive(instance)) terminateWindowsProcessInstance(instance);
    }
    const deadline = Date.now() + timeouts.groupKillMs;
    let survivors = [];
    do {
      survivors = lifecycle.windowsTreeSnapshot.filter((entry) => isWindowsProcessInstanceAlive(entry));
      if (!survivors.length) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    } while (Date.now() < deadline);
    if (survivors.length) throw new Error(`Chromium process tree ${processGroupId} survived termination: ${JSON.stringify(survivors)}`);
    if (!(await waitForRootClose(timeouts.rootCloseMs))) throw new Error(`Chromium root process ${processGroupId} did not emit close after its tree exited`);
    return;
  }
  if (!lifecycle.closed) { try { proc.kill(gracefulSignal); } catch (error) { if (error.code !== 'ESRCH') throw error; } }
  if (!(await waitForGroupExit(timeouts.groupGraceMs))) {
    signalOwnedTree(proc, 'SIGTERM');
    if (!(await waitForGroupExit(timeouts.groupTermMs))) {
      signalOwnedTree(proc, 'SIGKILL');
      if (!(await waitForGroupExit(timeouts.groupKillMs))) throw new Error(`Chromium process group ${processGroupId} survived SIGKILL: ${JSON.stringify(members())}`);
    }
  }
  if (!(await waitForRootClose(timeouts.rootCloseMs))) throw new Error(`Chromium root process ${processGroupId} did not emit close after its process group exited`);
}

class Connection {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message} ${msg.error.data ?? ''}`));
        else resolve(msg.result);
        return;
      }
      const key = `${msg.sessionId ?? ''}:${msg.method}`;
      for (const fn of this.listeners.get(key) ?? []) fn(msg.params);
      for (const fn of this.listeners.get(msg.method) ?? []) fn(msg.params, msg.sessionId);
    });
    ws.addEventListener('close', () => {
      for (const { reject } of this.pending.values()) reject(new Error('CDP cerrado'));
      this.pending.clear();
    });
  }

  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }

  on(method, fn, sessionId) {
    const key = `${sessionId ?? ''}:${method}`;
    if (!this.listeners.has(key)) this.listeners.set(key, new Set());
    this.listeners.get(key).add(fn);
    return () => this.listeners.get(key)?.delete(fn);
  }
}

async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', (event) => {
      const cause = event?.error;
      const detail = cause?.message ?? event?.message ?? 'WebSocket connection failed';
      reject(new Error(`CDP WebSocket connection failed: ${detail}`, cause ? { cause } : undefined));
    }, { once: true });
  });
  return new Connection(ws);
}

export class Page {
  constructor(conn, sessionId, targetId) {
    this.conn = conn;
    this.sessionId = sessionId;
    this.targetId = targetId;
    this.closed = false;
    this._listeners = [];
  }

  send(method, params = {}) {
    return this.conn.send(method, params, this.sessionId);
  }

  on(event, fn) {
    const method = event === 'pageerror' ? 'Runtime.exceptionThrown'
      : event === 'console' ? 'Runtime.consoleAPICalled'
        : event;
    const off = this.conn.on(method, (params) => {
      if (event === 'pageerror') {
        const detail = params.exceptionDetails;
        fn({ message: detail?.exception?.description || detail?.text || 'error' });
      } else if (event === 'console') {
        fn({
          type: params.type,
          text: (params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' '),
        });
      } else {
        fn(params);
      }
    }, this.sessionId);
    this._listeners.push(off);
  }

  async goto(url, options = {}) {
    const timeout = options.timeout ?? 30000;
    await this.send('Page.navigate', { url });
    const started = Date.now();
    while (Date.now() - started < timeout) {
      const state = await this.evaluate(() => document.readyState).catch(() => 'loading');
      if (state === 'complete') break;
      await sleep(50);
    }
    if (options.waitUntil === 'networkidle') await sleep(500);
  }

  async evaluate(fn, arg) {
    const source = typeof fn === 'string' ? fn : `(${fn.toString()})(${arg === undefined ? '' : JSON.stringify(arg)})`;
    const result = await this.send('Runtime.evaluate', {
      expression: source,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (result.exceptionDetails) {
      const detail = result.exceptionDetails;
      throw new Error(detail.exception?.description || detail.text || 'evaluate falló');
    }
    return result.result?.value;
  }

  async waitForFunction(fn, arg, options = {}) {
    const timeout = options.timeout ?? 30000;
    const started = Date.now();
    while (Date.now() - started < timeout) {
      const ok = await this.evaluate(fn, arg).catch(() => false);
      if (ok) return true;
      await sleep(50);
    }
    throw new Error('waitForFunction: tiempo agotado');
  }

  waitForTimeout(ms) { return sleep(ms); }

  async addStyleTag(content) {
    await this.evaluate((css) => {
      const style = document.createElement('style');
      style.textContent = css;
      document.head.appendChild(style);
    }, typeof content === 'string' ? content : content.content);
  }

  async screenshot(options = {}) {
    const params = { format: 'png' };
    if (options.clip) params.clip = { ...options.clip, scale: 1 };
    const { data } = await this.send('Page.captureScreenshot', params);
    const buffer = Buffer.from(data, 'base64');
    if (options.path) writeFileSync(options.path, buffer);
    return buffer;
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    for (const off of this._listeners) off();
    await this.conn.send('Target.closeTarget', { targetId: this.targetId }).catch(() => {});
  }
}

async function launchInternal(options = {}, lifecycleHooks = {}) {
  const executablePath = options.executablePath
    || CHROME_CANDIDATES.find((p) => existsSync(p));
  if (!executablePath) throw new Error('No se encontró un ejecutable de Chromium (define CHROMIUM_PATH)');

  const profile = mkdtempSync(join(tmpdir(), 'aurora-cdp-'));
  const args = [
    '--headless=new',
    ...(options.softwareGL ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--disable-gpu']),
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--hide-scrollbars',
    '--remote-debugging-port=0',
    '--user-data-dir=' + profile,
    'about:blank',
    ...(options.args ?? []),
  ];
  // Cada navegador tiene su propio grupo para que los procesos renderer/GPU
  // también se cierren si una auditoría falla antes de llamar browser.close().
  const cleanupProfile = () => {
    // One strict removal attempt. ENOTEMPTY and all other filesystem errors
    // remain visible; never remove the directory before process ownership ends.
    rmSync(profile, { recursive: true, force: true });
    if (existsSync(profile)) throw new Error(`Chromium profile still exists after removal: ${profile}`);
  };
  let proc;
  let processLifecycle;
  try {
    proc = spawn(executablePath, args, {
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: options.env ? { ...process.env, ...options.env } : process.env,
    });
    processLifecycle = trackProcessLifecycle(proc);
  } catch (spawnError) {
    try { cleanupProfile(); }
    catch (cleanupError) { throw new AggregateError([spawnError, cleanupError], `Chromium spawn failed and its profile could not be removed: ${profile}`); }
    throw spawnError;
  }
  const emergencyCleanup = () => {
    // Node's synchronous exit hook cannot await process-tree termination.
    // Kill the owned group, but deliberately leave the profile in place rather
    // than race an active browser while deleting files.
    try {
      if (proc.pid) {
        if (process.platform === 'win32') proc.kill('SIGKILL');
        else process.kill(-proc.pid, 'SIGKILL');
      }
    } catch (error) {
      if (error.code === 'ESRCH') return;
      try {
        process.stderr.write(
          `[Aurora CDP] Emergency process-tree termination failed for PID ${proc.pid}; ` +
          `profile retained at ${profile}: ${error.stack ?? error}\n`,
        );
      } catch { /* the parent process is already closing its stdio */ }
    }
  };
  process.once('exit', emergencyCleanup);

  let wsUrl;
  let conn;
  let stderrTail = '';
  proc.stderr.on('data', (chunk) => {
    stderrTail = (stderrTail + chunk.toString()).slice(-8192);
  });
  try {
    wsUrl = await new Promise((resolve, reject) => {
      let settled = false;
      let buffer = '';
      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        proc.stderr.off('data', onData);
        proc.off('exit', onExit);
        proc.off('error', onError);
        callback(value);
      };
      const onData = (chunk) => {
        buffer += chunk.toString();
        const match = buffer.match(/ws:\/\/[^\s]+/);
        if (match) finish(resolve, match[0]);
      };
      const diagnosticSuffix = () => stderrTail ? `\nChromium stderr:\n${stderrTail}` : '';
      const onExit = (code) => finish(reject, new Error(`Chromium terminó con código ${code}${diagnosticSuffix()}`));
      const onError = (error) => finish(reject, new Error(`${error.message}${diagnosticSuffix()}`, { cause: error }));
      const startupTimeoutMs = options.startupTimeoutMs ?? 20000;
      const timer = setTimeout(
        () => finish(reject, new Error(`Chromium no expuso DevTools en ${startupTimeoutMs}ms${diagnosticSuffix()}`)),
        startupTimeoutMs,
      );
      proc.stderr.on('data', onData);
      proc.once('exit', onExit);
      proc.once('error', onError);
    });
    conn = await connect(wsUrl);
  } catch (error) {
    let shutdownError;
    try {
      if (process.platform === 'win32' && proc.pid && !processLifecycle.closed) processLifecycle.windowsTreeSnapshot = captureWindowsProcessTree(proc.pid);
      await stopChromium(proc, processLifecycle, lifecycleHooks);
    } catch (failure) {
      shutdownError = failure;
    }

    let cleanupError;
    if (!shutdownError) {
      process.off('exit', emergencyCleanup);
      try { cleanupProfile(); } catch (failure) { cleanupError = failure; }
    }

    if (shutdownError || cleanupError) {
      throw new AggregateError(
        [error, ...(shutdownError ? [shutdownError] : []), ...(cleanupError ? [cleanupError] : [])],
        `CDP startup failed; shutdown/profile cleanup also failed. Profile retained at ${profile}`
      );
    }
    throw error;
  }
  const pages = [];

  const browser = {
    connection: conn,
    async newPage(pageOptions = {}) {
      const { targetId } = await conn.send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await conn.send('Target.attachToTarget', { targetId, flatten: true });
      const page = new Page(conn, sessionId, targetId);
      pages.push(page);
      await page.send('Page.enable');
      await page.send('Runtime.enable');
      await page.send('Log.enable').catch(() => {});
      if (pageOptions.viewport) {
        await page.send('Emulation.setDeviceMetricsOverride', {
          width: pageOptions.viewport.width,
          height: pageOptions.viewport.height,
          deviceScaleFactor: pageOptions.deviceScaleFactor ?? 1,
          mobile: false,
        });
      }
      await page.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
      }).catch(() => {});
      return page;
    },
    closePromise: null,
    async close() {
      if (this.closePromise) return this.closePromise;
      this.closePromise = (async () => {
        if (process.platform === 'win32' && !processLifecycle.closed) processLifecycle.windowsTreeSnapshot = captureWindowsProcessTree(proc.pid);
        for (const page of pages) await page.close().catch(() => {});

        // Browser.close may close the WebSocket without replying. Bound the
        // protocol wait, then verify/terminate the process group below.
        let closeRequestError;
        let closeTimer;
        await Promise.race([
          conn.send('Browser.close').catch((error) => { closeRequestError = error; }),
          new Promise((resolve) => { closeTimer = setTimeout(resolve, 750); }),
        ]);
        clearTimeout(closeTimer);
        try { conn.ws.close(); } catch (error) { closeRequestError ??= error; }

        try {
          await stopChromium(proc, processLifecycle, lifecycleHooks);
        } catch (shutdownError) {
          const detail = closeRequestError ? [closeRequestError, shutdownError] : [shutdownError];
          throw new AggregateError(detail, `Chromium shutdown could not be verified; profile retained at ${profile}`);
        }

        process.off('exit', emergencyCleanup);
        try {
          cleanupProfile();
        } catch (cleanupError) {
          throw new Error(`Chromium stopped, but profile cleanup failed at ${profile}`, { cause: cleanupError });
        }
      })();
      return this.closePromise;
    },
  };
  return browser;
}

// Public compatibility surface; lifecycle adapters remain test-only.
export async function launch(options = {}) { return launchInternal(options); }
export async function launchForTests(options = {}, lifecycleHooks = {}) { return launchInternal(options, lifecycleHooks); }
// Compatibilidad con el estilo de Playwright usado en las pruebas.
export default { chromium: { launch } };
