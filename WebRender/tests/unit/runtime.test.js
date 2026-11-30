import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDocument } from '../../src/engine/dom.js';
import { JavaScriptRuntime } from '../../src/engine/runtime.js';

function mockEngine() {
  const document = parseDocument('<html><body><button id="button">Ejecutar</button><div id="output"></div><form id="form"><input id="field" name="field"></form></body></html>');
  document.readyState = 'complete';
  const logs = [];
  return {
    document,
    documentURL: 'http://localhost/target.html',
    viewport: { width: 800, height: 600 },
    dpr: 1,
    logs,
    styleEngine: { getComputedStyle: () => ({ display: 'block', color: 'black' }) },
    layout: { getBoundingClientRect: () => ({ x: 0, y: 0, width: 80, height: 30 }), getBox: () => null },
    invalidate() {},
    consoleMessage(type, message) { logs.push({ type, message }); },
    focusElement(element) { document.activeElement = element; },
    activateElement() {},
    scrollTo() {},
    reload() {},
    events: { resetForm(form) { for (const field of form.querySelectorAll('input')) field.value = ''; } },
    resources: { fetchText: async () => '{"ok":true}' },
  };
}

test('QuickJS ejecuta ECMAScript, DOM, promesas y temporizadores', async () => {
  const engine = mockEngine();
  const runtime = await JavaScriptRuntime.create(engine);
  try {
    assert.equal(runtime.execute(`
      const button = document.getElementById('button');
      button.classList.add('active');
      button.classList.toggle('visible');
      document.getElementById('output').innerHTML = '<strong>listo</strong>';
      Promise.resolve(7).then(value => console.log('promise', value));
      setTimeout(() => document.getElementById('output').dataset.estado = 'temporizador', 10);
    `), true);
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.ok(engine.document.getElementById('button').classList.contains('active'));
    assert.ok(engine.document.getElementById('button').classList.contains('visible'));
    assert.equal(engine.document.getElementById('output').textContent, 'listo');
    assert.equal(engine.document.getElementById('output').dataset.get('estado'), 'temporizador');
    assert.ok(engine.logs.some((entry) => entry.message.includes('promise 7')));
  } finally { runtime.dispose(); }
});

test('eventos hacen bubbling y preventDefault llega al host', async () => {
  const engine = mockEngine();
  const runtime = await JavaScriptRuntime.create(engine);
  try {
    runtime.execute(`
      document.getElementById('button').addEventListener('click', event => {
        document.getElementById('output').textContent = event.target.id;
        event.preventDefault();
      });
    `);
    const result = runtime.dispatchEvent('click', engine.document.getElementById('button'), { bubbles: true, cancelable: true });
    assert.equal(result.defaultPrevented, true);
    assert.equal(engine.document.getElementById('output').textContent, 'button');
  } finally { runtime.dispose(); }
});

test('Node.dispatchEvent del guest usa el tipo real y acepta captura booleana', async () => {
  const engine = mockEngine();
  const runtime = await JavaScriptRuntime.create(engine);
  try {
    runtime.execute(`
      globalThis.hits = 0;
      const button = document.getElementById('button');
      button.addEventListener('guest-event', () => { globalThis.hits++; }, true);
      globalThis.result = button.dispatchEvent(new Event('guest-event', { bubbles: true }));
    `);
    assert.equal(await runtime.evaluateValue('globalThis.hits'), 1);
    assert.equal(await runtime.evaluateValue('globalThis.result'), true);
    const listeners = runtime.listeners.get(engine.document.getElementById('button')._id).get('guest-event');
    assert.equal(listeners.length, 1);
    assert.equal(listeners[0].capture, true);
  } finally { runtime.dispose(); }
});

test('removeEventListener elimina solo el registro capturado correspondiente', async () => {
  const engine = mockEngine();
  const runtime = await JavaScriptRuntime.create(engine);
  try {
    runtime.execute(`
      const button = document.getElementById('button');
      globalThis.callback = () => {};
      button.addEventListener('foo', callback);
      button.addEventListener('foo', callback);
      button.addEventListener('bar', callback);
      button.addEventListener('capture', callback, { capture: true });
      button.removeEventListener('foo', callback);
    `);
    assert.equal(runtime.listeners.get(engine.document.getElementById('button')._id).get('foo').length, 1);
    assert.equal(runtime.listeners.get(engine.document.getElementById('button')._id).get('bar').length, 1);
    assert.equal(runtime.listeners.get(engine.document.getElementById('button')._id).get('capture').length, 1);
    runtime.execute(`document.getElementById('button').removeEventListener('capture', callback, { capture: true });`);
    assert.equal(runtime.listeners.get(engine.document.getElementById('button')._id).get('capture').length, 0);
  } finally { runtime.dispose(); }
});

test('QuickJS interrumpe bucles infinitos y registra el error', async () => {
  const engine = mockEngine();
  const runtime = await JavaScriptRuntime.create(engine);
  try {
    const started = Date.now();
    assert.equal(runtime.execute('while (true) {}'), false);
    assert.ok(Date.now() - started < 3000);
    assert.ok(engine.logs.some((entry) => entry.type === 'error'));
  } finally { runtime.dispose(); }
});
