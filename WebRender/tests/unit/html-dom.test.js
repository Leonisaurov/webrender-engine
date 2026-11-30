import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDocument, parseFragment, decodeEntities, serializeNode } from '../../src/engine/dom.js';

test('HTML tokeniza etiquetas, atributos, entidades, comentarios y elementos vacíos', () => {
  const document = parseDocument('<!doctype html><html lang="es"><head><title>A &amp; B</title></head><body><!--nota--><main id="app" class="a b"><p>Hola&nbsp;mundo</p><img src="x.png" alt="X"></main></body></html>');
  assert.equal(document.documentElement.getAttribute('lang'), 'es');
  assert.equal(document.title, 'A & B');
  assert.equal(document.querySelector('main').id, 'app');
  assert.equal(document.querySelector('p').textContent, 'Hola\u00a0mundo');
  assert.equal(document.querySelector('img').getAttribute('alt'), 'X');
  assert.equal(document.querySelector('img').children.length, 0);
  assert.match(document.body.innerHTML, /<!--nota-->/);
});

test('HTML cierra elementos implícitos y conserva script como texto', () => {
  const document = parseDocument('<ul><li>uno<li>dos</ul><p>a<div>b</div><script>if (a < b) x++;</script>');
  assert.equal(document.querySelectorAll('li').length, 2);
  assert.equal(document.querySelector('li').textContent, 'uno');
  assert.equal(document.querySelector('div').textContent, 'b');
  assert.equal(document.querySelector('script').textContent, 'if (a < b) x++;');
});

test('DOM admite mutaciones, consultas, clases y serialización', () => {
  const document = parseDocument('<main><section class="box"><span id="x">uno</span></section></main>');
  document.readyState = 'complete';
  const section = document.querySelector('section');
  const x = document.getElementById('x');
  assert.ok(x.matches('main > section.box > span#x'));
  assert.ok(x.closest('section') === section);
  x.classList.add('active');
  x.classList.toggle('hidden');
  assert.ok(x.matches('.active.hidden'));
  x.classList.remove('hidden');
  const p = document.createElement('p');
  p.textContent = 'dos & tres';
  section.appendChild(p);
  assert.equal(section.children.length, 2);
  assert.match(serializeNode(section), /dos &amp; tres/);
  p.remove();
  assert.equal(section.querySelector('p'), null);
});

test('innerHTML y cloneNode producen nodos independientes con ownerDocument válido', () => {
  const document = parseDocument('<div id="root"></div>');
  document.readyState = 'complete';
  const root = document.getElementById('root');
  root.innerHTML = '<h3>Hola</h3><p>Mundo <b>activo</b></p>';
  assert.equal(root.innerHTML, '<h3>Hola</h3><p>Mundo <b>activo</b></p>');
  const clone = root.cloneNode(true);
  assert.notEqual(clone, root);
  assert.equal(clone.textContent, 'HolaMundo activo');
  clone.querySelector('b').classList.add('grande');
  assert.equal(root.querySelector('b').className, '');
});

test('parseFragment no añade un wrapper artificial', () => {
  const document = parseDocument('<div id="root"></div>');
  const fragment = parseFragment('<span>a</span><span>b</span>', document);
  assert.equal(fragment.children.length, 2);
  assert.equal(fragment.textContent, 'ab');
});

test('el parser sincroniza value, checked y style; cloneNode los conserva', () => {
  const document = parseDocument('<input id="field" value="hola" checked><div id="box" style="color: red; padding: 4px">X</div>');
  const field = document.getElementById('field');
  const box = document.getElementById('box');
  assert.equal(field.value, 'hola');
  assert.equal(field.checked, true);
  assert.equal(box.style.getPropertyValue('color'), 'red');
  assert.equal(box.style.getPropertyValue('padding'), '4px');
  const clone = box.cloneNode(true);
  assert.equal(clone.style.getPropertyValue('color'), 'red');
  assert.equal(clone.style.getPropertyValue('padding'), '4px');
});

test('decodeEntities resuelve referencias numéricas y desconocidas', () => {
  assert.equal(decodeEntities('&#x1F600; &#169; &desconocida;'), '😀 © &desconocida;');
});
