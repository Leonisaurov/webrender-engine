import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDocument } from '../../src/engine/dom.js';
import { parseStylesheet, parseDeclarations } from '../../src/engine/css/parser.js';
import { StyleEngine, matchesMediaQuery } from '../../src/engine/css/style.js';
import { parseColor, parseLength, parseTransform, transformToMatrix } from '../../src/engine/css/values.js';

function styleDocument(css, html, viewport = { width: 1000, height: 800 }) {
  const document = parseDocument(`<html><head><style>${css}</style></head><body>${html}</body></html>`);
  const engine = new StyleEngine(document, viewport);
  engine.rebuild();
  return { document, engine };
}

test('selector engine resuelve combinadores, atributos y pseudoclases estructurales', () => {
  const document = parseDocument('<main><ul><li class="a">1</li><li data-x="uno dos">2</li><li>3</li></ul><p><b>4</b></p></main>');
  assert.equal(document.querySelectorAll('main > ul > li').length, 3);
  assert.equal(document.querySelectorAll('li + li').length, 2);
  assert.equal(document.querySelectorAll('li ~ li').length, 2);
  assert.equal(document.querySelector('li:nth-child(2)').textContent, '2');
  assert.equal(document.querySelector('li:last-child').textContent, '3');
  assert.equal(document.querySelector('[data-x~="dos"]').textContent, '2');
  assert.equal(document.querySelector('p:has(> b)').textContent, '4');
});

test('CSS parser conserva reglas, media, keyframes, variables e !important', () => {
  const sheet = parseStylesheet(`
    :root { --ink: #123; color: var(--ink) !important; }
    @media (max-width: 700px) { .x { display: none; } }
    @keyframes fade { from { opacity: 0; } to { opacity: 1; } }
    @font-face { font-family: "X"; src: url("/x.woff2"); }
  `);
  assert.equal(sheet.rules.filter((rule) => rule.type === 'style').length, 1);
  assert.equal(sheet.rules.find((rule) => rule.type === 'media').rules.length, 1);
  assert.equal(sheet.keyframes.get('fade').length, 2);
  assert.equal(sheet.fontFaces.length, 1);
  const declarations = parseDeclarations('margin: 1px 2px; color: red !important; --x: calc(1px + 2px)');
  assert.equal(declarations[0].property, 'margin');
  assert.equal(declarations[1].important, true);
});

test('cascada aplica especificidad, orden, importancia, herencia y variables', () => {
  const { document } = styleDocument(`
    :root { --color: #123456; }
    body { color: black; font-size: 20px; }
    .target { color: red; }
    #target { color: blue; }
    #target { color: green !important; }
    .child { font-size: 2em; }
  `, '<div id="target" class="target"><span class="child">texto</span></div>');
  assert.equal(document.getElementById('target').computedStyle.color, 'green');
  assert.equal(document.querySelector('.child').computedStyle.color, 'green');
  assert.equal(document.querySelector('.child').computedStyle['font-size'], '40px');
});

test('media queries solo por característica y reglas responsivas', () => {
  assert.equal(matchesMediaQuery('(max-width: 700px)', { width: 390, height: 844 }), true);
  assert.equal(matchesMediaQuery('(max-width: 700px)', { width: 1000, height: 800 }), false);
  assert.equal(matchesMediaQuery('screen and (min-width: 700px)', { width: 800, height: 600 }), true);
  const { document } = styleDocument('.x { display: block; } @media (max-width: 700px) { .x { display: none; } }', '<div class="x"></div>', { width: 390, height: 844 });
  assert.equal(document.querySelector('.x').computedStyle.display, 'none');
});

test('line-height unitless se resuelve a píxeles calculados', () => {
  const { document } = styleDocument('body { font-size: 20px; } h1 { font-size: 2em; line-height: 1.08; }', '<h1>Título</h1>');
  assert.equal(document.querySelector('h1').computedStyle['font-size'], '40px');
  assert.equal(document.querySelector('h1').computedStyle['line-height'], '43.2px');
});

test('valores CSS resuelven longitudes, colores y transformadas', () => {
  assert.equal(parseLength('calc(100% - 20px)', { percentBase: 200 }), 180);
  assert.equal(parseLength('0'), 0);
  assert.equal(parseLength('clamp(16px, 5vw, 80px)', { viewportWidth: 1000 }), 50);
  assert.deepEqual(parseColor('#ff0000'), [255, 0, 0, 1]);
  assert.deepEqual(parseColor('rgba(0, 0, 0, .5)'), [0, 0, 0, 0.5]);
  assert.deepEqual(transformToMatrix(parseTransform('translateX(-10px)')), [1, 0, 0, 1, -10, 0]);
});
