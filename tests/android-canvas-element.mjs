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
const { RenderEngine, CanvasRecorder } = await import(moduleUrl);
globalThis.window = {
  devicePixelRatio: 1,
  location: { href: 'https://aurora.test/canvas', origin: 'https://aurora.test' },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  addEventListener() {},
  removeEventListener() {},
};

let nextHandle = 1;
const scheduled = new Map();
const scheduler = {
  now: () => 100,
  requestFrame(callback) { const id = nextHandle++; scheduled.set(id, callback); return id; },
  cancelFrame(id) { scheduled.delete(id); },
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
  mediaFeatures: { scripting: 'none' },
  networkBackend: {
    async request(request) {
      return { status: 404, statusText: 'Not Found', url: request.url, redirected: false, type: 'basic', headers: {}, body: '' };
    },
  },
});

try {
  await engine.loadDocument(`<!doctype html><html><head><style>
    html, body { margin: 0; padding: 0; }
    canvas { display: block; width: 80px; height: 40px; object-fit: fill; }
  </style></head><body><canvas id="page-canvas" width="24" height="16"></canvas></body></html>`, 'https://aurora.test/canvas');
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
  console.error(`Android canvas paint integration failed: ${error?.message ?? String(error)}`);
  process.exitCode = 1;
} finally {
  engine.destroy();
}
