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
        if (error.code !== 'ENOENT' && error.code !== 'ESRCH' && error.code !== 'EACCES') throw error;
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

async function stopChromium(proc, options = {}) {
  const processGroupId = proc.pid;
  const gracefulSignal = options.signal ?? 'SIGTERM';
  let rootClosed = proc.exitCode !== null || proc.signalCode !== null;
  proc.once('close', () => { rootClosed = true; });
  const waitForRootClose = async (timeoutMs) => {
    if (rootClosed) return true;
    return new Promise((resolve) => {
      const finish = (closed) => {
        clearTimeout(timer);
        proc.off('close', onClose);
        resolve(closed);
      };
      const onClose = () => { rootClosed = true; finish(true); };
      const timer = setTimeout(() => finish(false), timeoutMs);
      proc.once('close', onClose);
      if (rootClosed) finish(true);
    });
  };
  const members = () => processGroupId ? listProcessGroupMembers(processGroupId) : [];
  const waitForGroupExit = async (timeoutMs) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (members().length === 0) return true;
      // This bounded observation checks OS process state; it is not used as a
      // guessed shutdown delay. The profile stays untouched until the group is gone.
      await new Promise((resolve) => setTimeout(resolve, Math.min(20, deadline - Date.now())));
    }
    return members().length === 0;
  };

  if (!processGroupId) {
    const closed = await waitForRootClose(1000);
    if (!closed) throw new Error('Chromium spawn failed without a PID but did not close its process handle');
    return;
  }

  if (process.platform === 'win32') {
    if (proc.exitCode === null && proc.signalCode === null) {
      try { proc.kill(gracefulSignal); }
      catch (error) { if (error.code !== 'ESRCH') throw error; }
    }
    if (!(await waitForRootClose(750))) signalOwnedTree(proc, 'SIGTERM');
    if (!(await waitForRootClose(750))) signalOwnedTree(proc, 'SIGKILL');
    if (!(await waitForRootClose(1500))) {
      throw new Error(`Chromium PID ${processGroupId} did not exit after taskkill /T /F`);
    }
    return;
  }

  if (proc.exitCode === null && proc.signalCode === null) {
    try { proc.kill(gracefulSignal); }
    catch (error) { if (error.code !== 'ESRCH') throw error; }
  }

  // The root can exit while descendants continue to hold files. Check the
  // complete detached process group independently of ChildProcess#exit.
  if (!(await waitForGroupExit(750))) {
    signalOwnedTree(proc, 'SIGTERM');
    if (!(await waitForGroupExit(750))) {
      signalOwnedTree(proc, 'SIGKILL');
      if (!(await waitForGroupExit(1500))) {
        const survivors = members();
        throw new Error(`Chromium process group ${processGroupId} survived SIGKILL: ${JSON.stringify(survivors)}`);
      }
    }
  }

  if (!(await waitForRootClose(1000))) {
    throw new Error(`Chromium root process ${processGroupId} did not emit close after its group exited`);
  }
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
    ws.addEventListener('error', reject, { once: true });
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

export async function launch(options = {}) {
  const executablePath = options.executablePath
    || CHROME_CANDIDATES.find((p) => existsSync(p));
  if (!executablePath) throw new Error('No se encontró un ejecutable de Chromium (define CHROMIUM_PATH)');

  const profile = mkdtempSync(join(tmpdir(), 'aurora-cdp-'));
  const args = [
    '--headless=new',
    '--disable-gpu',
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
  const proc = spawn(executablePath, args, {
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: options.env ? { ...process.env, ...options.env } : process.env,
  });
  const cleanupProfile = () => {
    // One strict removal attempt. ENOTEMPTY and all other filesystem errors
    // remain visible; never remove the directory before process ownership ends.
    rmSync(profile, { recursive: true, force: true });
    if (existsSync(profile)) throw new Error(`Chromium profile still exists after removal: ${profile}`);
  };
  const emergencyCleanup = () => {
    // Node's synchronous exit hook cannot await process-tree termination.
    // Kill the owned group, but deliberately leave the profile in place rather
    // than race an active browser while deleting files.
    try {
      if (proc.pid) {
        if (process.platform === 'win32') proc.kill('SIGKILL');
        else process.kill(-proc.pid, 'SIGKILL');
      }
    } catch { /* the operating system has already reaped the process */ }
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
      await stopChromium(proc);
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
          await stopChromium(proc);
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

// Compatibilidad con el estilo de Playwright usado en las pruebas.
export default { chromium: { launch } };
