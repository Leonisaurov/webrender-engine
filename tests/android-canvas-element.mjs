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
const scheduledFrames = new Map();
let observedNavigationSignal;
const scheduler = {
  now: () => 100,
  requestFrame(callback) { const id = nextHandle++; scheduled.set(id, callback); scheduledFrames.set(id, callback); return id; },
  cancelFrame(id) { scheduled.delete(id); scheduledFrames.delete(id); },
  setTimeout(callback) { const id = nextHandle++; scheduled.set(id, callback); return id; },
  clearTimeout(id) { scheduled.delete(id); },
  setInterval(callback) { const id = nextHandle++; scheduled.set(id, callback); return id; },
  clearInterval(id) { scheduled.delete(id); },
};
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

  let paintedNotifications = 0;
  const unsubscribePainted = engine.on('painted', () => { paintedNotifications++; });
  const deliverNextFrame = timestamp => {
    const entry = scheduledFrames.entries().next().value;
    assert.ok(entry, 'engine has a scheduled positive-control frame');
    const [id, callback] = entry;
    scheduledFrames.delete(id);
    scheduled.delete(id);
    callback(timestamp);
  };

  sheetProbe.textContent = 'scheduled positive control';
  deliverNextFrame(201);
  assert.equal(paintedNotifications, 1,
    'the normal scheduled render emits one authoritative painted completion');

  sheetProbe.textContent = 'direct repaint target';
  engine.renderAndNotify(202);
  assert.equal(paintedNotifications, 2,
    'the direct Android render path emits one authoritative painted completion');
  deliverNextFrame(203);
  assert.equal(paintedNotifications, 2,
    'the next clean scheduled frame does not duplicate direct render completion');
  unsubscribePainted();
  console.log('Android page canvas context and nested paint integration passed');
} catch (error) {
  console.error(`Android canvas paint integration failed: ${error?.stack ?? error?.message ?? String(error)}`);
  process.exitCode = 1;
} finally {
  engine.destroy();
}
