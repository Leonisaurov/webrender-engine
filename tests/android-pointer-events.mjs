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
const outside = document.createElement('button');
document.documentElement = root;
document.appendChild(root);
root.appendChild(target);
root.appendChild(outside);
const engine = {
  document,
  rootScroll: { x: 0, y: 0 },
  scheduleTimeout(callback, delayMs) { return setTimeout(callback, delayMs); },
};
const input = new InputController(recorder.canvas, engine);
engine.input = input;
input.hit = () => ({ element: target });
const trace = [];
const touchTrace = [];
for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) {
  target.addEventListener(type, event => trace.push([
    event.type, event.pointerId, event.pointerType, event.isPrimary,
    event.width, event.height, event.pressure, event.buttons, event.target === target,
  ].join(':')));
}
for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
  target.addEventListener(type, event => {
    const changed = event.changedTouches[0];
    touchTrace.push([
      event.type, event.touches.length, event.targetTouches.length, event.changedTouches.length,
      changed.identifier, changed.target === target, changed.clientX, changed.pageY, changed.force,
    ].join(':'));
  });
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
recorder.dispatchHostEvent('pointerdown', {
  clientX: 28, clientY: 30, pointerId: 2, pointerType: 'touch', isPrimary: true,
  width: 1, height: 1, pressure: 0.25, button: 0, buttons: 1, cancelable: true,
});
recorder.dispatchHostEvent('pointercancel', {
  clientX: 28, clientY: 30, pointerId: 2, pointerType: 'touch', isPrimary: true,
  width: 1, height: 1, pressure: 0, button: 0, buttons: 0,
});

assert.deepEqual(trace, [
  'pointerdown:1:touch:true:1:1:0.5:1:true',
  'pointermove:1:touch:true:1:1:0.5:1:true',
  'pointerup:1:touch:true:1:1:0:0:true',
  'pointerdown:2:touch:true:1:1:0.25:1:true',
  'pointercancel:2:touch:true:1:1:0:0:true',
], 'Android forwards bounded touch pointer fields to Aurora page listeners');
assert.deepEqual(touchTrace, [
  'touchstart:1:1:1:1:true:20:20:0.5',
  'touchmove:1:1:1:1:true:25:24:0.5',
  'touchend:0:0:1:1:true:25:24:0',
  'touchstart:1:1:1:2:true:28:30:0.25',
  'touchcancel:0:0:1:2:true:28:30:0',
], 'Android forwards bounded TouchEvents with live, target, and changed touch lists');

const captureTrace = [];
input.hit = point => ({ element: point.clientX < 30 ? target : outside });
target.addEventListener('pointerdown', event => {
  input.setPointerCapture(target, event.pointerId);
  captureTrace.push(`down:${input.hasPointerCapture(target, event.pointerId)}`);
});
target.addEventListener('gotpointercapture', event => captureTrace.push(`got:${event.pointerId}`));
target.addEventListener('pointermove', event => captureTrace.push(`move:target:${event.clientX}`));
target.addEventListener('pointerup', event => captureTrace.push(`up:target:${event.clientX}`));
target.addEventListener('lostpointercapture', event => captureTrace.push(`lost:${event.pointerId}`));
outside.addEventListener('pointermove', event => captureTrace.push(`move:outside:${event.clientX}`));
recorder.dispatchHostEvent('pointerdown', {
  clientX: 20, clientY: 20, pointerId: 7, pointerType: 'touch', isPrimary: true,
  width: 1, height: 1, pressure: 0.5, button: 0, buttons: 1,
});
recorder.dispatchHostEvent('pointermove', {
  clientX: 80, clientY: 40, pointerId: 7, pointerType: 'touch', isPrimary: true,
  width: 1, height: 1, pressure: 0.5, button: 0, buttons: 1,
});
recorder.dispatchHostEvent('pointerup', {
  clientX: 80, clientY: 40, pointerId: 7, pointerType: 'touch', isPrimary: true,
  width: 1, height: 1, pressure: 0, button: 0, buttons: 0,
});
recorder.dispatchHostEvent('pointermove', {
  clientX: 90, clientY: 45, pointerId: 7, pointerType: 'touch', isPrimary: true,
  width: 1, height: 1, pressure: 0, button: 0, buttons: 0,
});
assert.deepEqual(captureTrace, [
  'down:true', 'got:7', 'move:target:80', 'up:target:80', 'lost:7', 'move:outside:90',
], 'pointer capture retargets movement and release while active and clears on pointerup');
target.addEventListener('pointermove', event => {
  if (event.pointerId === 8) {
    input.releasePointerCapture(target, event.pointerId);
    captureTrace.push(`release:${event.pointerId}`);
  }
});
recorder.dispatchHostEvent('pointerdown', {
  clientX: 20, clientY: 20, pointerId: 8, pointerType: 'touch', isPrimary: true,
  width: 1, height: 1, pressure: 0.5, button: 0, buttons: 1,
});
recorder.dispatchHostEvent('pointermove', {
  clientX: 80, clientY: 40, pointerId: 8, pointerType: 'touch', isPrimary: true,
  width: 1, height: 1, pressure: 0.5, button: 0, buttons: 1,
});
recorder.dispatchHostEvent('pointermove', {
  clientX: 90, clientY: 45, pointerId: 8, pointerType: 'touch', isPrimary: true,
  width: 1, height: 1, pressure: 0.5, button: 0, buttons: 1,
});
recorder.dispatchHostEvent('pointerup', {
  clientX: 90, clientY: 45, pointerId: 8, pointerType: 'touch', isPrimary: true,
  width: 1, height: 1, pressure: 0, button: 0, buttons: 0,
});
assert.deepEqual(captureTrace.slice(6), [
  'down:true', 'got:8', 'move:target:80', 'release:8', 'lost:8', 'move:outside:90',
], 'releasePointerCapture emits lostpointercapture and restores hit testing on the next move');
target.addEventListener('pointermove', event => {
  if (event.pointerId !== 9) return;
  input.setPointerCapture(outside, event.pointerId);
  input.releasePointerCapture(target, event.pointerId);
  captureTrace.push(`handoff:${input.hasPointerCapture(target, event.pointerId)}:${input.hasPointerCapture(outside, event.pointerId)}`);
});
target.addEventListener('lostpointercapture', event => {
  if (event.pointerId === 9) captureTrace.push('lost:old:9');
});
outside.addEventListener('gotpointercapture', event => {
  if (event.pointerId === 9) captureTrace.push('got:new:9');
});
outside.addEventListener('lostpointercapture', event => {
  if (event.pointerId === 9) captureTrace.push('lost:new:9');
});
recorder.dispatchHostEvent('pointerdown', {
  clientX: 20, clientY: 20, pointerId: 9, pointerType: 'touch', isPrimary: true,
  width: 1, height: 1, pressure: 0.5, button: 0, buttons: 1,
});
recorder.dispatchHostEvent('pointermove', {
  clientX: 80, clientY: 40, pointerId: 9, pointerType: 'touch', isPrimary: true,
  width: 1, height: 1, pressure: 0.5, button: 0, buttons: 1,
});
recorder.dispatchHostEvent('pointermove', {
  clientX: 100, clientY: 45, pointerId: 9, pointerType: 'touch', isPrimary: true,
  width: 1, height: 1, pressure: 0.5, button: 0, buttons: 1,
});
recorder.dispatchHostEvent('pointerup', {
  clientX: 100, clientY: 45, pointerId: 9, pointerType: 'touch', isPrimary: true,
  width: 1, height: 1, pressure: 0, button: 0, buttons: 0,
});
assert.deepEqual(captureTrace.slice(12), [
  'down:true', 'got:9', 'move:target:80', 'handoff:false:true', 'lost:9', 'lost:old:9',
  'got:new:9', 'move:outside:100', 'lost:new:9',
], 'releasePointerCapture only clears the pending target override when called by its target');
assert.doesNotThrow(() => input.releasePointerCapture(target, 99),
  'releasePointerCapture silently ignores inactive pointer identifiers');
assert.throws(() => input.setPointerCapture(target, 99), error => error.name === 'NotFoundError',
  'setPointerCapture rejects pointer identifiers without an active pointer');
input.detach();
console.log('Android PointerEvent, TouchEvent and pointer capture routing passed');
