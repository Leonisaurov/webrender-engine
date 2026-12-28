import assert from 'node:assert/strict';
import { ClientRectGeometry, GeometryBudgetError } from '../src/engine/layout/client-rects.ts';

let flushes = 0;
const engine = { flushLayout() { flushes++; } };
const geometry = new ClientRectGeometry(engine);
const budget = (maxWork: number, maxResults: number, operation = 'test geometry') =>
  ({ maxWork, maxResults, operation });

function nodeWithFragments(fragments: Array<{x:number;y:number;width:number;height:number}>) {
  return {
    parentElement: null,
    _primaryBox: { display: 'block', x: 0, y: 0, width: 20, height: 10, multiColumnFragments: fragments },
  };
}

const fragments = nodeWithFragments([
  { x: 20, y: 0, width: 10, height: 5 },
  { x: 0, y: 10, width: 12, height: 5 },
]);
assert.deepEqual(geometry.clientRectsFor(fragments, budget(32, 2)), [
  { left: 20, top: 0, width: 10, height: 5 },
  { left: 0, top: 10, width: 12, height: 5 },
], 'physical fragment enumeration keeps Box.multiColumnFragments order');

assert.throws(
  () => geometry.clientRectsFor(fragments, budget(32, 1, 'Element.getClientRects')),
  error => error instanceof GeometryBudgetError &&
    error.name === 'GeometryBudgetError' &&
    error.operation === 'Element.getClientRects' &&
    error.resource === 'results' &&
    error.limit === 1,
  'result exhaustion is explicit and does not return a partial sequence',
);

assert.throws(
  () => geometry.clientRectsFor(fragments, budget(1, 4, 'Element.getClientRects')),
  error => error instanceof GeometryBudgetError && error.resource === 'work',
  'work exhaustion is explicit',
);

const union = geometry.boundingClientRectFor(fragments, budget(32, 2));
assert.deepEqual(union, { left: 0, top: 0, width: 30, height: 15 },
  'bounding geometry unions every complete transformed fragment');

const empty = { parentElement: null, _primaryBox: null };
assert.deepEqual(geometry.clientRectsFor(empty, budget(4, 0)), []);
assert.equal(geometry.boundingClientRectFor(empty, budget(4, 0)), null);

const lineOwner: any = {
  fragments: [
    { element: null, lineIndex: 0, x: 0, y: 20, width: 8, height: 4 },
    { element: null, lineIndex: 1, x: 0, y: 0, width: 9, height: 4 },
  ],
  lineInfos: [{}, {}],
  children: [],
};
const inline = { parentElement: { parentElement: null, _primaryBox: lineOwner } };
lineOwner.fragments[0].element = inline;
lineOwner.fragments[1].element = inline;
const orderedInline = geometry.clientRectsFor(inline, budget(64, 2));
assert.deepEqual(orderedInline.map(rect => rect.top), [0, 20],
  'grouped inline rectangles preserve qualified top/left ordering');

const before = flushes;
assert.deepEqual(geometry.clientRectsFor(fragments, budget(32, 2)).length, 2);
assert.deepEqual(geometry.clientRectsFor(fragments, budget(32, 2)).length, 2);
assert.equal(flushes - before, 2, 'each independent query flushes layout and owns a fresh budget');

console.log('PASS shared geometry budget, ordering, union, empty and freshness contract');
