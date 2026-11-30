import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDocument, CustomEvent } from '../../src/engine/dom.js';
import { RenderEngine } from '../../src/engine/engine.js';
import { EventSystem } from '../../src/engine/events.js';

test('dispatchNative respeta captura, burbuja, stopPropagation y once', () => {
  const document = parseDocument('<main><button id="target">A</button></main>');
  const main = document.querySelector('main');
  const target = document.getElementById('target');
  const calls = [];
  main.addEventListener('test', () => calls.push('capture'), { capture: true });
  main.addEventListener('test', () => calls.push('bubble'));
  target.addEventListener('test', () => calls.push('target-capture'), { capture: true });
  target.addEventListener('test', () => calls.push('capture-once'), { capture: true, once: true });
  target.addEventListener('test', () => calls.push('target-bubble'));
  target.addEventListener('test', () => calls.push('once'), { once: true });
  const event = new CustomEvent('test', { bubbles: true });
  RenderEngine.prototype.dispatchNative.call({}, event, target);
  assert.deepEqual(calls, ['capture', 'target-capture', 'capture-once', 'target-bubble', 'once', 'bubble']);
  calls.length = 0;
  target.addEventListener('test', (event) => { calls.push('stop'); event.stopPropagation(); });
  RenderEngine.prototype.dispatchNative.call({}, new CustomEvent('test', { bubbles: true }), target);
  assert.deepEqual(calls, ['capture', 'target-capture', 'target-bubble', 'stop']);
});

test('null en opciones de eventos equivale a un objeto vacío', () => {
  const document = parseDocument('<button id="target">A</button>');
  const target = document.getElementById('target');
  let calls = 0;
  const callback = () => calls++;
  target.addEventListener('test', callback, null);
  RenderEngine.prototype.dispatchNative.call({}, new CustomEvent('test'), target);
  assert.equal(calls, 1);
  target.removeEventListener('test', callback, null);
  assert.equal(target._listeners.get('test').length, 0);
});

test('activate alterna checkbox y radio mediante eventos', () => {
  const document = parseDocument('<input id="check" type="checkbox" checked><input id="radio" type="radio">');
  const events = [];
  const engine = {
    document,
    runtime: { dispatchEvent(type, target) { events.push([type, target.id]); return {}; } },
    invalidate() {},
  };
  const checkbox = document.getElementById('check');
  EventSystem.prototype.activate.call({ engine }, checkbox);
  assert.equal(checkbox.checked, false);
  assert.equal(checkbox.hasAttribute('checked'), false);
  EventSystem.prototype.activate.call({ engine }, checkbox);
  assert.equal(checkbox.checked, true);
  const radio = document.getElementById('radio');
  EventSystem.prototype.activate.call({ engine }, radio);
  assert.equal(radio.checked, true);
  assert.ok(events.some(([type]) => type === 'change'));
});
