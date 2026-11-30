import { spawn } from 'node:child_process';
import { mkdtemp, readdir, rm, access, mkdir } from 'node:fs/promises';
import { constants } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

export async function findChromium() {
  const candidates = [];
  if (process.env.CHROMIUM_PATH) candidates.push(process.env.CHROMIUM_PATH);
  const cache = path.join(os.homedir(), '.cache', 'ms-playwright');
  try {
    const entries = await readdir(cache);
    for (const entry of entries.filter((name) => /^chromium-\d+$/.test(name)).sort().reverse()) {
      candidates.push(path.join(cache, entry, 'chrome-linux64', 'chrome'));
      candidates.push(path.join(cache, entry, 'chrome-linux', 'chrome'));
    }
  } catch { /* No browser cache. */ }
  candidates.push('/usr/bin/chromium', '/usr/bin/google-chrome');
  for (const candidate of candidates) {
    try { await access(candidate, constants.X_OK); return candidate; } catch { /* Try next. */ }
  }
  throw new Error('No se encontró Chromium. Define CHROMIUM_PATH con un ejecutable compatible.');
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

export class CDPClient {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    this.handlers = new Map();
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(`${message.error.message} (${message.error.code})`));
        else pending.resolve(message.result || {});
      } else {
        for (const handler of this.handlers.get(message.method) || []) handler(message.params || {});
      }
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method, handler) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(handler);
    return () => this.handlers.set(method, (this.handlers.get(method) || []).filter((entry) => entry !== handler));
  }

  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (result.exceptionDetails) {
      const description = result.exceptionDetails.exception?.description || result.exceptionDetails.text;
      throw new Error(description);
    }
    return result.result?.value;
  }

  async waitFor(expression, timeout = 30000, interval = 100) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      try { if (await this.evaluate(expression)) return; } catch { /* Page may still be navigating. */ }
      await new Promise((resolve) => setTimeout(resolve, interval));
    }
    throw new Error(`CDP waitFor agotó ${timeout} ms: ${expression}`);
  }

  async screenshot(file, clip = null) {
    const params = { format: 'png', captureBeyondViewport: false, fromSurface: true };
    if (clip) params.clip = { x: clip.x, y: clip.y, width: clip.width, height: clip.height, scale: 1 };
    const result = await this.send('Page.captureScreenshot', params);
    const { writeFile } = await import('node:fs/promises');
    await writeFile(file, Buffer.from(result.data, 'base64'));
    return file;
  }

  async click(x, y, button = 'left') {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 });
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons: button === 'left' ? 1 : 2, clickCount: 1 });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, clickCount: 1 });
  }

  async key(key, code = key, modifiers = 0) {
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, modifiers, nativeVirtualKeyCode: key.length === 1 ? key.toUpperCase().charCodeAt(0) : 13 });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, modifiers, nativeVirtualKeyCode: key.length === 1 ? key.toUpperCase().charCodeAt(0) : 13 });
  }

  async type(text) {
    for (const character of text) {
      await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key: character, code: `Key${character.toUpperCase()}`, text: character, unmodifiedText: character, nativeVirtualKeyCode: character.toUpperCase().charCodeAt(0) });
      await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key: character, code: `Key${character.toUpperCase()}` });
    }
  }

  close() { this.socket.close(); }
}

export async function launchChromium(url = 'about:blank', viewport = { width: 1440, height: 900 }) {
  const executablePath = await findChromium();
  const tempRoot = path.join(os.homedir(), 'Develop', '.tmp');
  await mkdir(tempRoot, { recursive: true });
  const userDataDir = await mkdtemp(path.join(tempRoot, 'webrender-cdp-'));
  const port = await freePort();
  const process = spawn(executablePath, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
    '--no-first-run', '--no-default-browser-check', '--disable-dev-shm-usage',
    '--remote-debugging-address=127.0.0.1', `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`, `--window-size=${viewport.width},${viewport.height}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  process.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
  const endpoint = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    try { const response = await fetch(`${endpoint}/json/version`); if (response.ok) { ready = true; break; } } catch { /* Starting. */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!ready) {
    process.kill('SIGTERM');
    throw new Error(`Chromium no expuso CDP: ${stderr.slice(-1000)}`);
  }
  const response = await fetch(`${endpoint}/json/new?${encodeURIComponent('about:blank')}`, { method: 'PUT' });
  if (!response.ok) throw new Error(`No se pudo crear el target CDP: ${response.status}`);
  const target = await response.json();
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  const client = new CDPClient(socket);
  await client.send('Page.enable');
  await client.send('Runtime.enable');
  await client.send('Log.enable');
  await client.send('Emulation.setDeviceMetricsOverride', { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: false });
  const errors = [];
  client.on('Runtime.exceptionThrown', (event) => errors.push(event.exceptionDetails?.exception?.description || event.exceptionDetails?.text));
  client.on('Runtime.consoleAPICalled', (event) => {
    if (event.type === 'error') errors.push(event.args.map((arg) => arg.value || arg.description || '').join(' '));
  });
  client.on('Log.entryAdded', (event) => { if (event.entry.level === 'error') errors.push(event.entry.text); });
  if (url !== 'about:blank') {
    const loaded = new Promise((resolve) => client.on('Page.loadEventFired', resolve));
    await client.send('Page.navigate', { url });
    await loaded;
    await client.waitFor('document.readyState === "complete"', 30000);
  }
  return {
    client,
    errors,
    async close() {
      try { await client.send('Browser.close'); } catch { /* Already closed. */ }
      socket.close();
      await new Promise((resolve) => { process.once('exit', resolve); setTimeout(resolve, 1000); });
      await rm(userDataDir, { recursive: true, force: true });
    },
  };
}
