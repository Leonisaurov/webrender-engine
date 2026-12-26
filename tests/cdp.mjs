// Cliente CDP mínimo sobre el WebSocket nativo de Node.
// Sustituye a Playwright en las pruebas: lanza Chromium headless con
// --remote-debugging-port y habla el protocolo directamente.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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

async function stopChromium(proc, signal = 'SIGTERM') {
  const signalRoot = (name) => {
    try {
      proc.kill(name);
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  };
  const signalTree = (name) => {
    if (process.platform === 'win32') return signalRoot(name);
    try { process.kill(-proc.pid, name); }
    catch (error) { if (error.code !== 'ESRCH') throw error; }
  };
  const exited = () => proc.exitCode !== null || proc.signalCode !== null;
  const waitForExit = async (timeout) => {
    if (exited()) return true;
    return new Promise((resolve) => {
      const finish = (didExit) => {
        clearTimeout(timer);
        proc.off('exit', onExit);
        resolve(didExit);
      };
      const onExit = () => finish(true);
      const timer = setTimeout(() => finish(false), timeout);
      proc.once('exit', onExit);
      if (exited()) finish(true);
    });
  };
  const processGroupExists = () => {
    if (process.platform === 'win32' || !proc.pid) return !exited();
    try {
      process.kill(-proc.pid, 0);
      return true;
    } catch (error) {
      if (error.code === 'ESRCH') return false;
      if (error.code === 'EPERM') return true;
      throw error;
    }
  };
  const waitForGroupExit = async (timeout) => {
    if (!processGroupExists()) return true;
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      await sleep(Math.min(25, Math.max(1, deadline - Date.now())));
      if (!processGroupExists()) return true;
    }
    return !processGroupExists();
  };

  if (!proc.pid) {
    if (await waitForExit(500)) return;
    throw new Error('Chromium no creó un proceso que pueda cerrarse');
  }
  if (!exited()) signalRoot(signal);
  if (!(await waitForExit(1000))) signalTree('SIGTERM');

  // Browser.close can exit the root Chromium process while renderer/GPU descendants still hold files below --user-data-dir. Wait for the whole
  // detached process group, not only ChildProcess#exit, before profile cleanup.
  if (process.platform !== 'win32' && !(await waitForGroupExit(500)) {
    signalTree('SIGTERM');
    if (!(await waitForGroupExit(500))) {
      signalTree('SIGKILL');
      if (!(await waitForGroupExit(1000))) {
        throw new Error(`El grupo Chromium ${proc.pid} no terminó después de SIGKILL`);
      }
    }
  } else if (process.platform === 'win32' && !exited()) {
    signalRoot('SIGKILL');
    if (!(await waitForExit(1000))) throw new Error('Chromium no terminó después de SIGKILL');
  }
  if (!(await waitForExit(1000))) throw new Error('El proceso Chromium raíz no terminó');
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
        fn({ message: detail.exception?.description || detail?text || 'error' });
      } else if (event === 'console') {
        fn( {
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
    const source = typeof fn === 'string' ? fn : `({fn.toString()})(${arg === undefined ? '' : JSON.stringify(arg)})`;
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
    const params = { format: 'png'' };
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
    const proc = spawn(executablePath, args, {
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const cleanupProfile = () => rmSync(profile, {
      recursive: true,
      force: true,
      maxRetries: 8,
      retryDelay: 100,
    });
    const emergencyCleanup = () => {
      try {
        if (process.platform === 'win32') proc.kill('SIGKILL');
        else process.kill(-proc.pid, 'SIGKILL');
      } catch { /* el navegador ya terminó */ }
      try { cleanupProfile(); } catch { /* proceso de salida: no propagar errores */ }
    };
    process.once('exit', emergencyCleanup);
    let wsUrl;
    let conn;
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
          const match = buffer.match(/ws:\/\/[\s]+/);
          if (match) finish(resolve, match[0]);
        };
        const onExit = (code) => finish(reject, new Error('Chromium terminó con código ' + code));
        const onError = (error) => finish(reject, error);
        const timer = setTimeout(
          () => finish(reject, new Error('Chromium no expuso DevTools en 20s')),
          20000,
        );
        proc.stderr.on('data', onData);
        proc.once('exit', onExit);
        proc.once('error', onError);
      });
      conn = await connect(wsUrl);
      } catch (error) {
        let shutdownError;
        try { await stopChromium(proc); } catch (failure) { shutdownError = failure; }
        process.off('exit', emergencyCleanup);
        let cleanupError;
        try { cleanupProfile(); } catch (failure) { cleanupError = failure; }
        if (shutdownError || cleanupError) {
          throw new AggregateError(
            [error, ...(shutdownError ? [shutdownError] : []), ...(cleanupError ? [cleanupError] : [])],
            'Falló el inicio CDP y también falló el cierre o la limpieza de Chromium',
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
        async close() {
          for (const page of pages) await page.close().catch(() => {});
          try {
            await Promise.race([
              conn.send('Browser.close').catch(() => {}),
              sleep(300),
            ]);
            try { conn.ws.close(); } catch { /* noop */ }
            await stopChromium(proc);
          } finally {
            process.off('exit', emergencyCleanup);
            cleanupProfile();
          }
        },
      };
      return browser;
    }

// Compatibilidad con el estilo de Playwright usado en las pruebas.
export default { chromium: { launch } };
