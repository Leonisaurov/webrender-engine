import assert from 'node:assert/strict';
import { build } from 'esbuild';

globalThis.window = { devicePixelRatio: 1 };

const bundle = await build({
  stdin: {
    contents: `
      export { InputController } from './src/engine/events/input.ts';
      export { CanvasRecorder } from './android/engine/canvas-recorder.ts';
      export { Document } from './src/engine/dom/nodes.ts';
    `,
    resolveDir: process.cwd(),
    sourcefile: 'android-pointer-events-test.ts',
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'es2020',
  write: false,
  logLevel: 'silent',
});
const moduleUrl = `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].contents).toString('base64')}`;
const { InputController, CanvasRecorder, Document } = await import(moduleUrl);

const recorder = new CanvasRecorder(320, 200);
const document = new Document();
const root = document.createElement('html');
const target = document.createElement('button');
document.documentElement = root;
document.appendChild(root);
root.appendChild(target);
const engine = { document, rootScroll: { x: 0, y: 0 } };
const input = new InputController(recorder.canvas, engine);
input.hit = () => ({ element: target });
const trace = [];
for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) {
  target.addEventListener(type, event => trace.push([
    event.type, event.pointerId, event.pointerType, event.isPrimary,
    event.width, event.height, event.pressure, event.buttons, event.target === target,
  ].join(':')));
}
recorder.dispatchHostEvent('pointerdown', {
  clientX: 20, clientY: 20, pointerId: 1, pointerType: 'touch', isPrimary: true,
  width: 1, height: 1, pressure: 0.5, button: 0, buttons: 1, cancelable: true,
});
recorder.dispatchHostEvent('pointermove', {
  clientX: 25, clientY: 24, pointerId: 1, pointerType: 'touch', isPrimary: true,
  width: 1, height: 1, pressure: 0.5, button: 0, buttons: 1,
});
recorder.dispatchHostEvent('pointerup', {
  clientX: 25, clientY: 24, pointerId: 1, pointerType: 'touch', isPrimary: true,
  width: 1, height: 1, pressure: 0, button: 0, buttons: 0, cancelable: true,
});
recorder.dispatchHostEvent('pointercancel', {
  clientX: 25, clientY: 24, pointerId: 1, pointerType: 'touch', isPrimary: true,
  width: 1, height: 1, pressure: 0, button: 0, buttons: 0,
});

assert.deepEqual(trace, [
  'pointerdown:1:touch:true:1:1:0.5:1:true',
  'pointermove:1:touch:true:1:1:0.5:1:true',
  'pointerup:1:touch:true:1:1:0:0:true',
  'pointercancel:1:touch:true:1:1:0:0:true',
], 'Android forwards bounded touch pointer fields to Aurora page listeners');
input.detach();
console.log('Android PointerEvent routing and touch fields passed');
