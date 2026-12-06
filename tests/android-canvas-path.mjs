import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';

const source = await readFile('android/engine/canvas-recorder.ts', 'utf8');
const { code } = await transform(source, { loader: 'ts', format: 'esm' });
const moduleUrl = `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const { CanvasRecorder } = await import(moduleUrl);

const recorder = new CanvasRecorder(64, 64);
const context = recorder.context;
context.globalAlpha = 0.25;
context.fillStyle = '#ff0000';
context.beginPath();
context.moveTo(5, 10);
context.quadraticCurveTo(10, 0, 15, 10);
context.bezierCurveTo(20, 20, 20, 0, 25, 10);
context.closePath();
context.fill('evenodd');

context.globalAlpha = 0.75;
context.strokeStyle = '#0000ff';
context.lineWidth = 3;
context.lineCap = 'round';
context.lineJoin = 'bevel';
context.beginPath();
context.moveTo(2, 30);
context.lineTo(20, 30);
context.stroke();

const commands = JSON.parse(recorder.toJSON());
assert.equal(commands.length, 2);
assert.deepEqual(commands[0].segments, [
  ['M', 5, 10], ['Q', 10, 0, 15, 10], ['C', 20, 20, 20, 0, 25, 10], ['Z'],
]);
assert.equal(commands[0].mode, 'fill');
assert.equal(commands[0].fillRule, 'evenodd');
assert.equal(commands[0].alpha, 0.25);
assert.equal(commands[1].mode, 'stroke');
assert.equal(commands[1].width, 3);
assert.equal(commands[1].lineCap, 'round');
assert.equal(commands[1].lineJoin, 'bevel');
assert.equal(commands[1].alpha, 0.75);
console.log('Android Canvas path serialization: curves, fill rule, stroke style, and alpha passed');
