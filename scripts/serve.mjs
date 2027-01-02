// Servidor estático mínimo para desarrollo local.
// Uso: node scripts/serve.mjs [--port 3000] [--dir dist]
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { extname, join, normalize, resolve } from 'node:path';

const args = process.argv.slice(2);
const getArg = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const port = Number(process.env.PORT || getArg('--port', 3000));
const root = resolve(getArg('--dir', 'dist'));
const jsFidelityFixtures = args.includes('--js-fidelity-fixtures');
const fixtureObservations = [];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

createServer((req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    if (jsFidelityFixtures && url.pathname === '/__js0c2__/health') {
      res.writeHead(204, { 'cache-control': 'no-store' });
      res.end();
      return;
    }
    if (jsFidelityFixtures && url.pathname === '/__js0c2__/observations') {
      const body = Buffer.from(JSON.stringify(fixtureObservations));
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-length': body.length, 'cache-control': 'no-store' });
      res.end(body);
      return;
    }
    if (jsFidelityFixtures && url.pathname.startsWith('/__js0c2__/')) {
      const [, , side, route] = url.pathname.split('/');
      const chunks = [];
      req.on('data', chunk => chunks.push(chunk));
      req.on('end', () => {
        const requestBody = Buffer.concat(chunks);
        let status = 200, headers = { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' };
        let responseBody;
        if (route === 'ok') {
          responseBody = Buffer.from('{"fixture":"aurora-js0c2","bytes":[0,255,65]}');
          headers['content-type'] = 'application/json; charset=utf-8';
          headers['x-js0c2-fixture'] = 'ok';
        } else if (route === 'status-418') {
          status = 418; responseBody = Buffer.from('teapot-body'); headers['content-type'] = 'text/plain; charset=utf-8';
        } else if (route === 'headers') {
          responseBody = Buffer.from('header-body'); headers['content-type'] = 'text/plain; charset=utf-8'; headers['x-mixed-cap'] = 'Value'; headers['x-repeat'] = 'A';
        } else if (route === 'echo') {
          headers['content-type'] = 'application/json; charset=utf-8';
          responseBody = Buffer.from(JSON.stringify({ method: req.method, requestHeaders: req.headers, requestBody: requestBody.toString('utf8') }));
        } else if (route === 'slow') {
          responseBody = Buffer.from('slow-body');
        } else {
          status = 404; responseBody = Buffer.from('missing-fixture'); headers['content-type'] = 'text/plain; charset=utf-8';
        }
        const record = { side, route, method: req.method, origin: req.headers.origin ?? null, requestHeaders: req.headers, requestBodyBytes: requestBody.length, requestBodySha256: createHash('sha256').update(requestBody).digest('hex'), responseStatus: status, responseBytes: responseBody.length, responseSha256: createHash('sha256').update(responseBody).digest('hex'), receivedAt: new Date().toISOString() };
        fixtureObservations.push(record);
        console.log(`JS0C2_FIXTURE ${JSON.stringify(record)}`);
        const send = () => { res.writeHead(status, { ...headers, 'content-length': responseBody.length }); res.end(responseBody); };
        if (route === 'slow') setTimeout(send, 150); else send();
      });
      return;
    }
    let pathname = decodeURIComponent(url.pathname);
    if (pathname.endsWith('/')) pathname += 'index.html';
    const filePath = resolve(join(root, normalize(pathname).replace(/^(\.\.[/\\])+/, '')));
    if (!filePath.startsWith(root) || !existsSync(filePath) || statSync(filePath).isDirectory()) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(`404 ${pathname}`);
      return;
    }
    res.writeHead(200, {
      'content-type': MIME[extname(filePath).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-cache',
      'access-control-allow-origin': '*',
    });
    createReadStream(filePath).pipe(res);
  } catch (err) {
    res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(String(err));
  }
}).listen(port, '0.0.0.0', () => {
  console.log(`Aurora en http://0.0.0.0:${port} (dir: ${root})`);
});
