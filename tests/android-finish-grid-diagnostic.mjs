import assert from 'node:assert/strict';
import { build } from 'esbuild';
import pw from './cdp.mjs';

const androidPageRuntimeStub = {
  name: 'android-page-runtime-boundary',
  setup(builder) {
    builder.onResolve({ filter: /^\.\/js\/runtime$/ }, args => ({
      path: args.path,
      namespace: 'android-page-runtime',
      pluginData: { resolveDir: args.resolveDir },
    }));
    builder.onLoad({ filter: /.*/, namespace: 'android-page-runtime' }, () => ({
      contents: `export class ScriptRuntime { static async create() { throw new Error('Page scripts disabled in this test'); } }`,
      loader: 'js',
    }));
  },
};

const bundle = await build({
  entryPoints: ['android/engine/entry.ts'],
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: 'es2020',
  write: false,
  logLevel: 'silent',
  plugins: [androidPageRuntimeStub],
});

const nativeRequests = [];
const nativeFrames = new Map();
const nativeTimers = new Map();
globalThis.__auroraNativeRequestFrame = id => nativeFrames.set(id, true);
globalThis.__auroraNativeCancelFrame = id => nativeFrames.delete(id);
globalThis.__auroraNativeScheduleTimer = (id, delayMs, repeat) => nativeTimers.set(id, { delayMs, repeat });
globalThis.__auroraNativeCancelTimer = id => nativeTimers.delete(id);
// Android entry requires the asynchronous page-request bridge even when this
// renderer-only suite replaces the guest JavaScript runtime.
globalThis.__auroraNativeResourceStart = () => -1;
globalThis.__auroraNativeResourcePoll = () => null;
globalThis.__auroraNativeResourceCancel = () => {};
globalThis.__auroraNativeResourceRequest = (url, destination, method) => {
  nativeRequests.push({ url, destination, method });
  if (url === 'http://redirect.example/start') {
    return {
      status: 200, statusText: 'OK', url: 'https://redirect.example/final',
      redirected: true, type: 'basic', headers: { 'content-type': 'text/html' },
      body: '<!doctype html><html><head><link rel="stylesheet" href="http://resources.example/after-redirect.css"></head><body>Redirected page</body></html>',
    };
  }
  if (url === 'https://downgrade.example/start') {
    throw new Error('HTTPS to HTTP redirects are blocked');
  }
  if (url === 'https://images.example/vector' || url === 'https://images.example/unsafe') {
    const svg = url.endsWith('/unsafe')
      ? '<svg xmlns="http://www.w3.org/2000/svg" width="11" height="13"><image href="https://images.example/forbidden.png" width="11" height="13"/></svg>'
      : '<svg xmlns="http://www.w3.org/2000/svg" width="7" height="9"><rect width="7" height="9" fill="red"/></svg>';
    return {
      status: 200, statusText: 'OK', url, redirected: false, type: 'basic',
      headers: { 'content-type': 'application/x-aurora-svg-source' },
      body: svg,
    };
  }
  if (url === 'https://images.example/pixel.png') {
    return {
      status: 200, statusText: 'OK', url, redirected: false, type: 'basic',
      headers: { 'content-type': 'image/png' },
      body: JSON.stringify({ id: 'a'.repeat(64), width: 4, height: 3 }),
    };
  }
  return {
    status: 200, statusText: 'OK', url, redirected: false, type: 'basic',
    headers: { 'content-type': 'text/css' }, body: 'body { color: #123456; }',
  };
};
// Match the Android production environment: page scripting is exposed, even
// when a particular document has no executable scripts and needs no guest.
globalThis.__auroraNativeGuestEval = () => 'null';
globalThis.__auroraNativeGuestDispose = () => {};
const compositorReads = [];
globalThis.__auroraNativeCanvasRead = (commands, x, y, width, height, canvasWidth, canvasHeight) => {
  assert.ok(width * height <= 8192 && JSON.parse(commands).length > 0);
  compositorReads.push({ x, y, width, height, canvasWidth, canvasHeight });
  const pixels = Buffer.alloc(width * height * 4);
  for (let i = 0; i < pixels.length; i += 4) pixels.fill(255, i, i + 4);
  return pixels.toString('base64');
};

globalThis.__auroraNativeTextMeasure = requestJson => {
  const request = JSON.parse(requestJson);
  const size = request.size;
  if (request.kind === 'font') {
    const digit = size * 0.54;
    return JSON.stringify({ ascent: size * 0.8, descent: size * 0.2,
      lineHeight: size * 1.2, xHeight: size * 0.5,
      tabularDigitAdvance: digit, digitWidths: Array(10).fill(digit) });
  }
  const widthOf = character => /\s/.test(character) ? size * 0.29
    : /[ilI.,'`!:;|]/.test(character) ? size * 0.29
      : /[MW@#%&]/.test(character) ? size * 0.86
        : /[\u2e80-\u9fff\uf900-\ufaff]/.test(character) ? size
          : size * (request.weight >= 600 ? 0.59 : 0.54);
  const text = Array.from(request.text);
  const width = text.reduce((sum, character) => sum + widthOf(character), 0)
    + Math.max(0, text.length - 1) * request.letterSpacing;
  return JSON.stringify({ width });
};
const bundleUrl = `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].contents).toString('base64')}`;
await import(bundleUrl);


const inspectorApi = globalThis.AuroraAndroid;
// Responsive ordinary finish-options layout; no external page or service.
const finishLayout = '<style>html,body{margin:0}#finishes{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;max-width:200px}label{display:block;height:64px} @media(max-width:190px){#finishes{grid-template-columns:1fr}}</style><div id="finishes"><label id="warm-finish">Warm</label><label id="cool-finish">Cool</label></div>';
const browser=await pw.chromium.launch();
const failures=[];
try { for (const width of [320,180]) {
  await inspectorApi.load(finishLayout,width,480,'https://aurora.test/preferences');
  const tree=inspectorApi.inspectTree(),generation=tree.generation;
  const queue=[...tree.nodes], bounds={};
  for(let index=0;index<queue.length&&index<64;index++){
    const node=queue[index];
    if(node.label==='<label#warm-finish>'||node.label==='<label#cool-finish>'){
      bounds[node.label]=inspectorApi.inspectSelect(generation,node.id).bounds;
    }
    if(node.hasChildren)queue.push(...inspectorApi.inspectTree(generation,node.id).nodes);
  }
  const warm=bounds['<label#warm-finish>'],cool=bounds['<label#cool-finish>'];
  assert.ok(warm&&cool,'Both actual layout boxes exist');
  const page=await browser.newPage({viewport:{width,height:480}});
  await page.goto('data:text/html,'+encodeURIComponent(finishLayout),{waitUntil:'domcontentloaded'});
  const reference=await page.evaluate(()=>['warm-finish','cool-finish'].flatMap(id=>{const r=document.getElementById(id).getBoundingClientRect();return [r.x,r.y,r.width,r.height]}));
  const actual=[warm.x,warm.y,warm.width,warm.height,cool.x,cool.y,cool.width,cool.height];
  console.log('FINISH_GRID_GEOMETRY '+JSON.stringify({width,reference,actual}));
  if(JSON.stringify(reference)!==JSON.stringify(actual))failures.push({width,reference,actual});

} } finally {await browser.close();inspectorApi.close();}
assert.deepEqual(failures,[],'Responsive ordinary grid must match actual Chromium geometry');
