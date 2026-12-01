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
  const proc = spawn(executablePath, args, { stdio: ['ignore', 'pipe', 'pipe'] });

  const wsUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Chromium no expuso DevTools en 20s')), 20000);
    let buffer = '';
    proc.stderr.on('data', (chunk) => {
      buffer += chunk.toString();
      const match = buffer.match(/ws:\/\/[^\s]+/);
      if (match) { clearTimeout(timer); resolve(match[0]); }
    });
    proc.on('exit', (code) => { clearTimeout(timer); reject(new Error('Chromium terminó con código ' + code)); });
  });

  const conn = await connect(wsUrl);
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
      try { conn.ws.close(); } catch { /* noop */ }
      proc.kill('SIGTERM');
      await sleep(150);
      if (!proc.killed) proc.kill('SIGKILL');
      rmSync(profile, { recursive: true, force: true });
    },
  };
  return browser;
}

// Compatibilidad con el estilo de Playwright usado en las pruebas.
export default { chromium: { launch } };
