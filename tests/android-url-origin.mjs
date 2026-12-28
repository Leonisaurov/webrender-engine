import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
  stdin: {
    contents: `export { androidHttpOrigin } from './android/engine/http-origin.ts';`,
    resolveDir: process.cwd(),
    sourcefile: 'android-url-origin-test.ts',
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'es2020',
  write: false,
  logLevel: 'silent',
});
const moduleUrl = `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].contents).toString('base64')}`;
const { androidHttpOrigin } = await import(moduleUrl);

assert.equal(androidHttpOrigin('http://LOCALHOST:80/module.js?x=1'), 'http://localhost');
assert.equal(androidHttpOrigin('https://example.test:443/a'), 'https://example.test');
assert.equal(androidHttpOrigin('https://example.test:8443/a'), 'https://example.test:8443');
assert.equal(androidHttpOrigin('http://example.test:080/b'), 'http://example.test');
assert.equal(androidHttpOrigin('http://[2001:db8::1]:80/a'), 'http://[2001:db8::1]');
assert.equal(androidHttpOrigin('http://localhost:4175/'), 'http://localhost:4175');
assert.notEqual(androidHttpOrigin('http://localhost:4174/'), androidHttpOrigin('http://localhost:4175/'));
for (const invalid of [
  '/module.js', 'file:///module.js', 'blob:http://example.test/id', 'http:///missing-host',
  'http://example.test:', 'http://user@example.test/module.js', 'http://[broken]/module.js',
  'http://example.test:65536/module.js', 'http://bad host/module.js',
]) {
  assert.equal(androidHttpOrigin(invalid), null, `rejects malformed or unsupported URL: ${invalid}`);
}

console.log('Android HTTP origin parsing passed without a host URL global');
