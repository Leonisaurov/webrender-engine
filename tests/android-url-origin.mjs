import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
  stdin: {
    contents: `export { androidHttpOrigin, resolveAndroidResourceUrl } from './android/engine/http-origin.ts';
      export { ResourceLoader } from './src/engine/resources/resources.ts';`,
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
const { androidHttpOrigin, resolveAndroidResourceUrl, ResourceLoader } = await import(moduleUrl);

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
const base = 'http://localhost:4174/nested/page.html?old=1#old';
assert.equal(resolveAndroidResourceUrl('/fetch.json', base), 'http://localhost:4174/fetch.json');
assert.equal(resolveAndroidResourceUrl('next.json', base), 'http://localhost:4174/nested/next.json');
assert.equal(resolveAndroidResourceUrl('../fetch.json', base), 'http://localhost:4174/fetch.json');
assert.equal(resolveAndroidResourceUrl('?new=2', base), 'http://localhost:4174/nested/page.html?new=2');
assert.equal(resolveAndroidResourceUrl('#new', base), 'http://localhost:4174/nested/page.html?old=1#new');
assert.equal(resolveAndroidResourceUrl('//other.test/file', base), 'http://other.test/file');
assert.equal(resolveAndroidResourceUrl('https://other.test/file', base), 'https://other.test/file');
assert.equal(resolveAndroidResourceUrl('data:text/plain,ok', base), 'data:text/plain,ok');
assert.equal(resolveAndroidResourceUrl('/fetch.json', 'about:blank'), '/fetch.json');
const nativeResources = new ResourceLoader({
  request: async () => { throw new Error('URL resolution test must not request a resource'); },
  resolveUrl: resolveAndroidResourceUrl,
});
assert.equal(
  nativeResources.resolveUrl('nested/replacement-nested.css', 'http://localhost:4174/replacement-delayed.css'),
  'http://localhost:4174/nested/replacement-nested.css',
  'native ResourceLoader resolves nested stylesheet URLs through its platform backend without a browser URL global',
);
const pages = 'https://leonisaurov.github.io/webrender-engine/target/index.html';
for (const [raw, expected] of [
  ['styles.css', '/webrender-engine/target/styles.css'],
  ['img/hero-dashboard.svg', '/webrender-engine/target/img/hero-dashboard.svg'],
  ['../target-sites/assets/hn-news.css', '/webrender-engine/target-sites/assets/hn-news.css'],
  ['/webrender-engine/target-sites/assets/hn-news.css', '/webrender-engine/target-sites/assets/hn-news.css'],
  ['nested/', '/webrender-engine/target/nested/'],
  ['assets//image.png', '/webrender-engine/target/assets//image.png'],
  ['../', '/webrender-engine/'],
  ['./', '/webrender-engine/target/'],
  ['', '/webrender-engine/target/index.html'],
]) assert.equal(resolveAndroidResourceUrl(raw, pages), 'https://leonisaurov.github.io' + expected);
assert.equal(resolveAndroidResourceUrl('font.woff2', 'https://leonisaurov.github.io/webrender-engine/target/fonts/'),
  'https://leonisaurov.github.io/webrender-engine/target/fonts/font.woff2');
assert.equal(resolveAndroidResourceUrl('', base), 'http://localhost:4174/nested/page.html?old=1');
console.log('Android relative URL resolution passed without a host URL global');
