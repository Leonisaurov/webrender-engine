import assert from 'node:assert/strict';
import { build } from 'esbuild';

const pageRuntimeStub = {
  name: 'android-canvas-test-runtime-stub',
  setup(builder) {
    builder.onResolve({ filter: /^\.\/js\/runtime$/ }, args => ({
      path: args.path,
      namespace: 'android-canvas-test-runtime',
      pluginData: { resolveDir: args.resolveDir },
    }));
    builder.onLoad({ filter: /.*/, namespace: 'android-canvas-test-runtime' }, () => ({
      contents: `export class ScriptRuntime { static async create() { throw new Error('Page runtime is not used by this canvas paint test'); } }`,
      loader: 'js',
    }));
  },
};

const bundle = await build({
  stdin: {
    contents: `
      export { RenderEngine } from './src/engine/engine.ts';
      export { CanvasRecorder } from './android/engine/canvas-recorder.ts';
      export { createAndroidTextBackend } from './android/engine/text-backend.ts';
    `,
    resolveDir: process.cwd(),
    sourcefile: 'android-canvas-element-test.ts',
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'es2020',
  write: false,
  logLevel: 'silent',
  plugins: [pageRuntimeStub],
});
const moduleUrl = `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].contents).toString('base64')}`;
const { RenderEngine, CanvasRecorder, createAndroidTextBackend } = await import(moduleUrl);
globalThis.window = {
  devicePixelRatio: 1,
  location: { href: 'https://aurora.test/canvas', origin: 'https://aurora.test' },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  addEventListener() {},
  removeEventListener() {},
};

let nextHandle = 1;
const scheduled = new Map();
let observedNavigationSignal;
const scheduler = {
  now: () => 100,
  requestFrame(callback) { const id = nextHandle++; scheduled.set(id, callback); return id; },
  cancelFrame(id) { scheduled.delete(id); },
  setTimeout(callback) { const id = nextHandle++; scheduled.set(id, callback); return id; },
  clearTimeout(id) { scheduled.delete(id); },
  setInterval(callback) { const id = nextHandle++; scheduled.set(id, callback); return id; },
  clearInterval(id) { scheduled.delete(id); },
};
const compositorReads = [];
const compositorRecorder = new CanvasRecorder(194, 154, (commands, x, y, width, height, canvasWidth, canvasHeight) => {
  compositorReads.push({ x, y, width, height, canvasWidth, canvasHeight });
  assert.equal(JSON.parse(commands)[0].op, 'rect');
  assert.ok(width * height <= 8192);
  const bytes = Buffer.alloc(width * height * 4);
  for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) {
    const i = (row * width + column) * 4;
    bytes[i] = y + row; bytes[i + 1] = column; bytes[i + 3] = 255;
  }
  return bytes.toString('base64');
});
compositorRecorder.context.fillRect(0, 0, 194, 154);
assert.throws(() => compositorRecorder.context.getImageData(0, 0, 194, 154), /8192/);
const tiled = CanvasRecorder.readCompositorPixels(compositorRecorder.context, 194, 154);
assert.equal(tiled.length, 194 * 154 * 4);
assert.deepEqual(compositorReads.map(r => [r.y, r.height]), [[0, 42], [42, 42], [84, 42], [126, 28]]);
for (const [row, column] of [[0, 0], [41, 193], [42, 0], [84, 100], [153, 193]]) {
  const i = (row * 194 + column) * 4;
  assert.deepEqual([...tiled.slice(i, i + 4)], [row, column, 0, 255]);
}
assert.throws(() => CanvasRecorder.readCompositorPixels(compositorRecorder.context, 512, 512), /budget/);
console.log('Android privileged compositor tiled readback preserves row coordinates and guest limits');

const surface = new CanvasRecorder(160, 100);
const engine = new RenderEngine({
  canvas: surface.canvas,
  viewport: { width: 160, height: 100 },
  scheduler,
  // This is an Android host integration test. Keep text measurement on the
  // same injected platform contract used by android/engine/entry.ts instead
  // of depending on a browser-global document/canvas in Node.
  textBackend: createAndroidTextBackend(),
  pageScripting: { javascript: false, lua: false },
  mediaFeatures: { scripting: 'none' },
  networkBackend: {
    async request(request) {
      if (request.destination === 'document') observedNavigationSignal = request.signal;
      return { status: 404, statusText: 'Not Found', url: request.url, redirected: false, type: 'basic', headers: {}, body: '' };
    },
  },
});

try {
  const abortedNavigation = new AbortController();
  abortedNavigation.abort();
  await engine.loadUrl('https://aurora.test/aborted', { signal: abortedNavigation.signal });
  assert.equal(observedNavigationSignal, abortedNavigation.signal,
    'document request receives the host cancellation signal');
  assert.equal(engine.document, null, 'an aborted document response is never parsed');

  await engine.loadDocument(`<!doctype html><html><head><style>
    html, body { margin: 0; padding: 0; }
    canvas { display: block; width: 80px; height: 40px; object-fit: fill; }
    .sheet-probe { color: rgb(12, 34, 56); }
  </style></head><body><canvas id="page-canvas" width="24" height="16"></canvas></body></html>`, 'https://aurora.test/canvas');
  const sheetProbe = engine.document.createElement('div');
  sheetProbe.setAttribute('class', 'sheet-probe');
  engine.document.body.appendChild(sheetProbe);
  const sheet = engine.styleSheets.find(candidate => candidate.ownerNode?.tagName === 'style');
  assert.ok(sheet, 'loaded inline stylesheet retains its owner node');
  const computedColor = () => new Map(engine.getComputedStyleInfo(sheetProbe).computed).get('color');
  const activeColor = computedColor();
  assert.equal(engine.setStyleSheetDisabled(sheet, true), true);
  const disabledColor = computedColor();
  assert.notEqual(disabledColor, activeColor,
    `disabling a sheet removes its rules from shared cascade (active=${activeColor}, disabled=${disabledColor})`);
  assert.equal(engine.setStyleSheetDisabled(sheet, false), true);
  assert.equal(engine.setStyleSheetMedia(sheet, '(min-width: 500px)'), true);
  const unmatchedMediaColor = computedColor();
  assert.notEqual(unmatchedMediaColor, activeColor, 'nonmatching owner media excludes the sheet');
  assert.equal(engine.setStyleSheetMedia(sheet, 'all'), true);
  assert.equal(computedColor(), activeColor,
    'updating owner media restores the sheet rules');
  const loadFonts = engine.loadApplicableFontFaces.bind(engine);
  engine.loadApplicableFontFaces = async () => {};
  assert.equal(engine.replaceStyleSheetRules(sheet,
    'canvas { display:block; width:80px; height:40px; object-fit:fill; } .sheet-probe { color: rgb(56, 34, 12); }'), true);
  assert.equal(computedColor(), 'rgb(56, 34, 12)',
    'replaceSync updates shared cascade rules');
  let importedStylesheetUrl = '';
  assert.equal(await engine.replaceStyleSheetRulesAsync(sheet,
    '@import url("/replacement.css"); canvas { display:block; width:80px; height:40px; object-fit:fill; } .sheet-probe { background-color: rgb(1, 2, 3); }', {
      loadStylesheetText: async url => {
        importedStylesheetUrl = url;
        return '.sheet-probe { color: rgb(12, 34, 56); }';
      },
    }), true);
  assert.equal(importedStylesheetUrl, 'https://aurora.test/replacement.css');
  assert.equal(computedColor(), 'rgb(12, 34, 56)',
    'async replacement expands imports before applying the shared rule set');
  let finishPendingFontLoad;
  engine.loadApplicableFontFaces = () => new Promise(resolve => { finishPendingFontLoad = resolve; });
  assert.equal(await engine.replaceStyleSheetRulesAsync(sheet,
    'canvas { display:block; width:80px; height:40px; object-fit:fill; } .sheet-probe { color: rgb(56, 34, 12); }'), true,
    'stylesheet replacement settles after its rules commit without waiting on font loading');
  assert.equal(computedColor(), 'rgb(56, 34, 12)');
  finishPendingFontLoad();
  engine.loadApplicableFontFaces = loadFonts;

  const element = engine.document.getElementById('page-canvas');
  assert.ok(element);
  const pageCanvas = new CanvasRecorder(24, 16);
  pageCanvas.context.fillStyle = '#e6007e';
  pageCanvas.context.fillRect(1, 2, 8, 6);
  element._androidCanvasRecorder = pageCanvas;

  engine.invalidate('layout');
  engine.flushLayout();
  surface.resetCommands();
  engine.paint();

  const image = JSON.parse(surface.toJSON()).find(command => command.op === 'image');
  assert.ok(image, 'Aurora paints a page canvas through its nested Android display list');
  assert.equal(image.width, 80);
  assert.equal(image.height, 40);
  assert.deepEqual(image.commands.map(command => command.op), ['rect']);
  assert.equal(image.commands[0].color, '#e6007e');
  console.log('Android page canvas context and nested paint integration passed');
} catch (error) {
  console.error(`Android canvas paint integration failed: ${error?.stack ?? error?.message ?? String(error)}`);
  process.exitCode = 1;
} finally {
  engine.destroy();
}
