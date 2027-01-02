import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build, transform } from 'esbuild';

const recorderSource = await readFile('android/engine/canvas-recorder.ts', 'utf8');
const { code: recorderCode } = await transform(recorderSource, { loader: 'ts', format: 'esm' });
const recorderUrl = `data:text/javascript;base64,${Buffer.from(recorderCode).toString('base64')}`;
const { CanvasRecorder } = await import(recorderUrl);

const inputBuild = await build({
  entryPoints: ['src/engine/events/input.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
  logLevel: 'silent',
});
const inputUrl = `data:text/javascript;base64,${Buffer.from(inputBuild.outputFiles[0].contents).toString('base64')}`;
const { InputController } = await import(inputUrl);

globalThis.window = { devicePixelRatio: 1 };
const recorder = new CanvasRecorder(320, 480);
const scrollCalls = [];
let samePageTarget = null;
let externalNavigation = null;
const anchorTarget = { id: 'details' };
const anchor = {
  nodeType: 1,
  tagName: 'a',
  _state: { active: false },
  _listeners: null,
  _computedStyle: null,
  childNodes: [],
  parentNode: null,
  parentElement: null,
  disabled: false,
  // Match the real Element.type getter; an anchor defaults to its tag name.
  get type() { return this.getAttribute('type') ?? (this.tagName === 'input' ? 'text' : this.tagName); },
  hasAttribute(name) { return name === 'href'; },
  getAttribute(name) { return name === 'href' ? '#details' : null; },
  contains(node) { return node === this; },
};
const boxStyle = {
  get(name) {
    if (name === 'clip-path') return 'none';
    if (name === 'visibility' || name === 'content-visibility') return 'visible';
    if (name === 'pointer-events') return 'auto';
    return 'visible';
  },
  hasContainment() { return false; },
  overflowX: 'visible',
  overflowY: 'visible',
};
const rootBox = {
  element: anchor,
  style: boxStyle,
  display: 'block',
  positioned: 'static',
  x: 0, y: 0, width: 320, height: 480,
  borders: [{ width: 0 }, { width: 0 }, { width: 0 }, { width: 0 }],
  children: [], fragments: [], zIndex: 'auto', isAnonymous: false,
};
const engine = {
  rootScroll: { x: 0, y: 0 },
  rootBox,
  document: {
    documentElement: anchor,
    getElementById(id) { return id === 'details' ? anchorTarget : null; },
  },
  scrollAt(...args) { scrollCalls.push(args); },
  scheduleTimeout(callback, delayMs) { return setTimeout(callback, delayMs); },
  requestPaint() {},
  requestFocus() {},
  invalidateScopedDom() {},
  scrollElementIntoView(target) { samePageTarget = target; },
  navigate(url) { externalNavigation = url; },
};
const input = new InputController(recorder.canvas, engine);

const wheelAccepted = recorder.dispatchHostEvent('wheel', {
  clientX: 38,
  clientY: 74,
  deltaX: 0,
  deltaY: 45,
  deltaMode: 0,
  cancelable: true,
});
assert.equal(wheelAccepted, false, 'InputController consumes the wheel event');
assert.deepEqual(scrollCalls, [[38, 74, 0, 45]], 'wheel input reaches RenderEngine.scrollAt in CSS pixels');

assert.equal(recorder.dispatchHostEvent('mousedown', {
  clientX: 38, clientY: 74, button: 0, buttons: 1, cancelable: true,
}), false);
assert.equal(recorder.dispatchHostEvent('mouseup', {
  clientX: 38, clientY: 74, button: 0, buttons: 0, cancelable: true,
}), false);
assert.equal(samePageTarget, anchorTarget, 'same-page anchor activation scrolls its target into view');
assert.equal(externalNavigation, null, 'same-page anchor activation does not invoke external navigation');

let onceCount = 0;
const onceListener = event => {
  onceCount++;
  event.preventDefault();
};
recorder.canvas.addEventListener('native-tap', onceListener, { once: true });
assert.equal(recorder.dispatchHostEvent('native-tap', { cancelable: true }), false);
assert.equal(recorder.dispatchHostEvent('native-tap', { cancelable: true }), true);
assert.equal(onceCount, 1, 'once listeners are removed after the first dispatch');

input.detach();
console.log('Android Canvas input bridge: scroll, same-page anchor, and listener lifecycle passed');
