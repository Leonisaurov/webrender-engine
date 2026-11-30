import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseDocument } from '../../src/engine/dom.js';
import { StyleEngine } from '../../src/engine/css/style.js';
import { LayoutEngine } from '../../src/engine/layout.js';

test('fixture HTML independiente se distribuye con su propio stylesheet', async () => {
  const html = await readFile(new URL('../fixtures/generic.html', import.meta.url), 'utf8');
  const document = parseDocument(html);
  const styles = new StyleEngine(document, { width: 800, height: 600 });
  styles.rebuild();
  const layout = new LayoutEngine(document, { width: 800, height: 600 }, null, null);
  layout.compute(styles);

  const container = layout.getBoundingClientRect(document.querySelector('.fixture-container'));
  assert.equal(container.x, 100);
  assert.equal(container.width, 600);

  const flex = [...document.querySelector('.row').children].map((element) => layout.getBoundingClientRect(element));
  assert.deepEqual(flex.map((rect) => rect.width), [290, 290]);
  assert.equal(flex[1].x - flex[0].x, 310);

  const grid = [...document.querySelector('.grid').children].map((element) => layout.getBoundingClientRect(element));
  assert.deepEqual(grid.map((rect) => rect.width), [290, 290]);
  assert.equal(grid[1].x - grid[0].x, 310);

  const positioner = layout.getBoundingClientRect(document.querySelector('.positioner'));
  const pin = layout.getBoundingClientRect(document.querySelector('.pin'));
  assert.equal(pin.width, 50);
  assert.equal(pin.height, 40);
  assert.equal(positioner.x + positioner.width - pin.x - pin.width, 10);
  assert.equal(positioner.y + positioner.height - pin.y - pin.height, 10);

  assert.equal(document.querySelectorAll('tbody tr').length, 1);
  assert.ok(layout.getBox(document.querySelector('tbody tr')).borderBoxHeight > 0);
});
