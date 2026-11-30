import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDocument } from '../../src/engine/dom.js';
import { StyleEngine } from '../../src/engine/css/style.js';
import { LayoutEngine } from '../../src/engine/layout.js';

function layout(css, html, width = 800, height = 600) {
  const document = parseDocument(`<html><head><style>${css}</style></head><body>${html}</body></html>`);
  const styles = new StyleEngine(document, { width, height });
  styles.rebuild();
  const engine = new LayoutEngine(document, { width, height }, null, null);
  engine.compute(styles);
  return { document, styles, layout: engine };
}

test('flujo normal calcula box model y colapso de márgenes', () => {
  const { document, layout: engine } = layout(`
    body { margin: 0; }
    .parent { width: 300px; padding: 10px; border: 2px solid black; }
    h1 { margin: 0 0 20px; font-size: 20px; line-height: 1; }
    p { margin: 10px 0; font-size: 16px; line-height: 1; }
  `, '<div class="parent"><h1>Título</h1><p>Texto</p></div>');
  const parent = engine.getBox(document.querySelector('.parent'));
  const heading = engine.getBox(document.querySelector('h1'));
  const paragraph = engine.getBox(document.querySelector('p'));
  assert.equal(parent.contentWidth, 300);
  assert.equal(parent.borderBoxWidth, 324);
  assert.equal(heading.x, 12);
  assert.equal(paragraph.y, heading.y + heading.borderBoxHeight + 20);
});

test('Flexbox distribuye espacio y Grid crea columnas fr', () => {
  const { document, layout: engine } = layout(`
    body { margin: 0; }
    .flex { display: flex; width: 400px; gap: 20px; }
    .flex > div { flex: 1; }
    .grid { display: grid; width: 400px; grid-template-columns: 1fr 1fr; column-gap: 20px; }
  `, '<div class="flex"><div>A</div><div>B</div></div><div class="grid"><div>C</div><div>D</div></div>');
  const flexChildren = document.querySelector('.flex').children.map((element) => engine.getBoundingClientRect(element));
  assert.ok(Math.abs(flexChildren[0].width - 190) < 0.01);
  assert.ok(Math.abs(flexChildren[1].width - 190) < 0.01);
  const gridChildren = document.querySelector('.grid').children.map((element) => engine.getBoundingClientRect(element));
  assert.ok(Math.abs(gridChildren[0].width - 190) < 0.01);
  assert.equal(gridChildren[1].x - gridChildren[0].x, 210);
});

test('posicionamiento absoluto y texto participan en layout', () => {
  const { document, layout: engine } = layout(`
    body { margin: 0; }
    .parent { position: relative; width: 300px; height: 200px; }
    .absolute { position: absolute; left: 10px; top: 20px; width: 50px; height: 30px; }
    .text { width: 80px; font-size: 16px; line-height: 1.25; }
  `, '<div class="parent"><span class="absolute"></span></div><p class="text">una frase bastante larga para varias líneas</p>');
  const absolute = engine.getBoundingClientRect(document.querySelector('.absolute'));
  assert.equal(absolute.x, 10);
  assert.equal(absolute.y, 20);
  assert.equal(absolute.width, 50);
  const textBox = engine.getBox(document.querySelector('.text'));
  assert.ok(textBox.inlineLines.length > 1);
  assert.ok(textBox.borderBoxHeight > 20);
});

test('getBoundingClientRect incluye transforms 2D', () => {
  const { document, layout: engine } = layout('.box { width: 100px; height: 50px; transform: rotate(90deg); }', '<div class="box"></div>');
  const rect = engine.getBoundingClientRect(document.querySelector('.box'));
  assert.ok(Math.abs(rect.width - 50) < 0.001);
  assert.ok(Math.abs(rect.height - 100) < 0.001);
});

test('getBoundingClientRect resuelve porcentajes por eje y transform-origin', () => {
  const { document, layout: engine } = layout(`
    body { margin: 0; }
    .box { position: absolute; left: 0; top: 0; width: 100px; height: 50px; }
    .x { transform: translateX(50%); }
    .xy { transform: translate(50%, 50%); }
    .zero { transform: scale(2); transform-origin: 0 0; }
    .bottom { transform: scale(2); transform-origin: bottom; }
  `, '<div class="box x"></div><div class="box xy"></div><div class="box zero"></div><div class="box bottom"></div>');
  const rect = (selector) => engine.getBoundingClientRect(document.querySelector(selector));
  assert.equal(rect('.x').x, 50);
  assert.equal(rect('.xy').x, 50);
  assert.equal(rect('.xy').y, 25);
  assert.deepEqual([rect('.zero').x, rect('.zero').y, rect('.zero').width, rect('.zero').height], [0, 0, 200, 100]);
  assert.deepEqual([rect('.bottom').x, rect('.bottom').y, rect('.bottom').width, rect('.bottom').height], [-50, -50, 200, 100]);
});

test('media query recalcula columnas al cambiar viewport', () => {
  const { document, styles, layout: engine } = layout('.grid { display: grid; grid-template-columns: 1fr 1fr; } @media (max-width: 500px) { .grid { grid-template-columns: 1fr; } }', '<div class="grid"><div>A</div><div>B</div></div>', 800, 600);
  assert.equal(document.querySelector('.grid').computedStyle['grid-template-columns'], '1fr 1fr');
  styles.viewport = { width: 390, height: 844 };
  engine.viewport = styles.viewport;
  styles.rebuild();
  engine.compute(styles);
  assert.equal(document.querySelector('.grid').computedStyle['grid-template-columns'], '1fr');
});
