import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
  stdin: {
    contents: "export { ResourceLoader } from './src/engine/resources/resources.ts'; export { HTMLParser } from './src/engine/html/parser.ts'; export { resolveAndroidResourceUrl } from './android/engine/http-origin.ts'; export { segmentText } from './src/engine/text/metrics.ts'; export { createAndroidTextBackend } from './android/engine/text-backend.ts'; export { ComputedStyle } from './src/engine/css/cascade.ts';",
    resolveDir: process.cwd(),
    sourcefile: 'android-svg-resources-test.ts',
  },
  bundle: true, platform: 'node', format: 'esm', target: 'es2020', write: false, logLevel: 'silent',
});
const { ResourceLoader, HTMLParser, resolveAndroidResourceUrl, segmentText, createAndroidTextBackend, ComputedStyle } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const base = 'https://leonisaurov.github.io/webrender-engine/target/index.html';
const svgUrl = 'https://leonisaurov.github.io/webrender-engine/target/img/hero-dashboard.svg';
const fallbackUrl = 'https://leonisaurov.github.io/webrender-engine/target/img/mislabeled.svg';
const requests = [], raster = [];
globalThis.window = { location: { origin: 'https://aurora.local' }, devicePixelRatio: 1 };
globalThis.Image = class {
  set src(url) { raster.push(url); queueMicrotask(() => this.onload?.()); }
  naturalWidth = 80;
  naturalHeight = 40;
  complete = true;
};
const response = (url, status, body) => ({status, statusText:'',url,redirected:false,type:'basic',headers:{},body});
const loader = new ResourceLoader({
  rasterizesExternalSvg: false,
  resolveUrl: resolveAndroidResourceUrl,
  request: async request => {
    requests.push(request);
    return request.url === svgUrl
      ? response(request.url, 200, '<svg viewBox="0 0 100 50"><rect width="100" height="50"/></svg>')
      : response(request.url, 200, 'not an SVG');
  },
});
let invalidations = 0;
loader.onImageSettled = () => invalidations++;
const doc = HTMLParser.parseDocument('<img id="real" src="img/hero-dashboard.svg"><img id="fallback" src="img/mislabeled.svg">').getDocument();
await loader.loadDocumentImages(doc, base);
assert.equal(doc.getElementById('real')._svgDocument.tagName, 'svg');
assert.equal(doc.getElementById('real')._imageFailed, false);
assert.equal(doc.getElementById('fallback')._loadedImage.naturalWidth, 80);
assert.deepEqual(requests.map(request => [request.url,request.destination,request.initiatorUrl]),
  [[svgUrl,'svg',base],[fallbackUrl,'svg',base]]);
assert.deepEqual(raster, [fallbackUrl], 'real SVG avoids unsupported Android raster fetch, invalid SVG keeps raster fallback');
assert.ok(invalidations >= 2, 'SVG and raster intrinsic sizes invalidate layout');
await loader.loadDocumentImages(doc, base);
assert.equal(requests.length, 2, 'second image pass reuses SVG cache');
assert.deepEqual(raster, [fallbackUrl], 'second pass reuses raster cache');
console.log('ANDROID_NATIVE_SVG_RESOURCES_OK');

const originalIntl = globalThis.Intl;
try {
  delete globalThis.Intl;
  const style = {family:'sans-serif',size:16,weight:400,style:'normal',letterSpacing:null};
  const backend = createAndroidTextBackend();
  const cjk = segmentText('日本語',style,'normal',backend);
  assert.equal(cjk.map(word => word.text).join(''),'日本語');
  assert.ok(cjk.length > 1);
  const thai = segmentText('ภาษาไทย',style,'normal',backend);
  assert.equal(thai.map(word => word.text).join(''),'ภาษาไทย');
  assert.ok(thai.length > 1);
  const emergency = segmentText('abc',{...style,wordBreak:'break-all'},'normal',backend);
  assert.equal(emergency.map(word => word.text).join(''),'abc');
  assert.equal(emergency.length,3);
} finally { globalThis.Intl = originalIntl; }
console.log('ANDROID_NATIVE_NO_INTL_TEXT_OK');

doc._engine = { networkBackend: { resolveUrl: resolveAndroidResourceUrl } };
const target = doc.getElementById('real');
const css = new ComputedStyle(target, new Map([['background-image','url("triangle.svg")']]), new Map());
css._resourceBases.set('background-image', 'https://leonisaurov.github.io/webrender-engine/target-sites/assets/hn-news.css');
assert.equal(css.backgroundImages[0].url, 'https://leonisaurov.github.io/webrender-engine/target-sites/assets/triangle.svg');
console.log('ANDROID_NATIVE_CSS_RESOURCE_BASE_OK');
