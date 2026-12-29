import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, cp, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import net from 'node:net';

const root = process.cwd();
const serverScript = resolve(root, 'scripts/android-fixture-server.py');
const sourceFixtures = resolve(root, 'android/browser/assets/fixtures');
const fixtureDir = await mkdtemp(join(root, '.android-fixture-server-'));

async function unusedPort() {
  const server = net.createServer();
  await new Promise((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolveListen);
  });
  const address = server.address();
  assert(address && typeof address === 'object');
  const port = address.port;
  await new Promise((resolveClose, reject) => server.close(error => error ? reject(error) : resolveClose()));
  return port;
}

const ports = [await unusedPort(), await unusedPort()];
const processes = [];
try {
  await cp(sourceFixtures, fixtureDir, { recursive: true });
  const rows = Array.from({ length: 900 }, (_, index) => `<div>STRESS_ROW_${String(index).padStart(4, '0')}</div>`).join('\n');
  await writeFile(join(fixtureDir, 'touch-stress.html'), `<!doctype html><html><body>${rows}</body></html>`);

  for (const port of ports) {
    const child = spawn('python3', [serverScript, '--port', String(port), '--directory', fixtureDir], {
      cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let diagnostics = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { diagnostics += chunk; });
    child.stderr.setEncoding('utf8').on('data', chunk => { diagnostics += chunk; });
    child.on('exit', (code, signal) => {
      if (code !== null && code !== 0) diagnostics += `\nserver exited ${code} (${signal})`;
    });
    processes.push({ child, get diagnostics() { return diagnostics; } });
  }

  const origins = ports.map(port => `http://127.0.0.1:${port}`);
  async function request(origin, route, options) {
    let lastError;
    for (let attempt = 0; attempt < 50; attempt++) {
      try { return await fetch(`${origin}${route}`, options); }
      catch (error) {
        lastError = error;
        await new Promise(resolveWait => setTimeout(resolveWait, 100));
      }
    }
    assert.fail(`fixture server did not become ready for ${route}: ${lastError}`);
  }
  async function body(origin, route) {
    const response = await request(origin, route);
    assert.equal(response.status, 200, `${route} status`);
    return response;
  }

  const staticCases = [
    ['/network.html', 'LOCAL_NETWORK_RENDER_OK'],
    ['/modules.html', 'AURORA_MODULE_INLINE_OK'],
    ['/module-entry.js', 'AURORA_DYNAMIC_IMPORT_OK'],
    ['/module-tla.js', 'await Promise.resolve'],
    ['/module-simple.js', 'AURORA_MODULE_SIMPLE_OK'],
    ['/module-api.js', 'module-helper.js'],
    ['/module-lazy.js', 'lazyValue'],
    ['/input.html', 'Aurora IME test field'],
    ['/image.html', 'red pixel fixture'],
    ['/animation.html', 'aurora-fade'],
    ['/touch-stress.html', 'STRESS_ROW_0899'],
    ['/multi-touch.html', 'AURORA_MULTI_TOUCH_PENDING'],
    ['/fetch.json', 'AURORA_PAGE_FETCH_OK'],
  ];
  for (const [route, expected] of staticCases) {
    assert((await (await body(origins[0], route)).text()).includes(expected), `${route} content`);
  }

  assert((await (await body(origins[0], '/script-navigation.html')).text()).includes('location.assign'));
  assert((await (await body(origins[0], '/script-navigation-destination.html')).text()).includes('SCRIPT_NAVIGATION_OK'));
  assert((await (await body(origins[0], '/replacement.css')).text()).includes('replacement-nested.css'));
  assert((await (await body(origins[0], '/replacement-delayed.css')).text()).includes('replacement-nested.css'));
  assert((await (await body(origins[0], '/nested/replacement-nested.css')).text()).includes('cssom-replace-probe'));

  const binary = new Uint8Array(await (await body(origins[0], '/binary.bin')).arrayBuffer());
  assert.deepEqual([...binary], [0, 255, 65, 195, 169]);
  const font = new Uint8Array(await (await body(origins[0], '/test-font.ttf')).arrayBuffer());
  assert.deepEqual([...font.slice(0, 4)], [0, 1, 0, 0]);
  assert(font.length > 0 && font.length <= 512 * 1024);
  const pixel = new Uint8Array(await (await body(origins[0], '/pixel.png')).arrayBuffer());
  assert.deepEqual([...pixel.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);

  const redirect = await request(origins[0], '/redirect.json', { redirect: 'manual' });
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.get('location'), '/fetch.json');
  const corsJson = await body(origins[1], '/cors.json');
  assert.equal(corsJson.headers.get('access-control-allow-origin'), '*');
  assert.deepEqual(await corsJson.json(), { cors: 'allowed' });
  const preflight = await request(origins[1], '/cors-echo', { method: 'OPTIONS' });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-methods'), 'POST');
  assert.equal(preflight.headers.get('access-control-allow-headers'), 'x-aurora-cors');

  for (const [origin, route] of [[origins[0], '/echo'], [origins[1], '/cors-echo']]) {
    const response = await request(origin, route, {
      method: 'POST', headers: { 'content-type': 'text/plain', 'x-aurora-cors': 'host-check' }, body: 'smoke-body',
    });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), 'POST_OK:smoke-body');
    if (route === '/cors-echo') assert.equal(response.headers.get('x-aurora-server'), 'fixture');
  }
  const binaryEcho = await request(origins[0], '/binary-echo', {
    method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: binary,
  });
  assert.equal(binaryEcho.status, 200);
  assert.deepEqual([...new Uint8Array(await binaryEcho.arrayBuffer())], [...binary]);
  const oversized = await request(origins[0], '/echo', {
    method: 'POST', body: new Uint8Array(512 * 1024 + 1),
  });
  assert.equal(oversized.status, 413);

  console.log(`PASS Android fixture server: ${staticCases.length + 13} route/transport assertions across two origins`);
} finally {
  for (const { child } of processes) child.kill('SIGTERM');
  await Promise.all(processes.map(({ child }) => new Promise(resolveExit => {
    if (child.exitCode !== null) resolveExit();
    else { child.once('exit', resolveExit); setTimeout(() => { child.kill('SIGKILL'); resolveExit(); }, 2000).unref(); }
  })));
  await rm(fixtureDir, { recursive: true, force: true });
}
