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

const clippedLayer = new CanvasRecorder(64, 64);
const layerContext = clippedLayer.context;
layerContext.save();
layerContext.beginPath();
layerContext.rect(4, 5, 20, 18);
layerContext.clip();
const drawingSource = new CanvasRecorder(32, 32);
drawingSource.context.fillStyle = '#00ff00';
drawingSource.context.fillRect(0, 0, 32, 32);
layerContext.globalAlpha = 0.5;
layerContext.drawImage(drawingSource.canvas, 2, 3, 16, 12, 8, 9, 24, 20);
layerContext.restore();
const layerCommands = JSON.parse(clippedLayer.toJSON());
assert.deepEqual(layerCommands.map(command => command.op), ['save', 'clip', 'image', 'restore']);
assert.deepEqual(layerCommands[1].segments, [['M', 4, 5], ['L', 24, 5], ['L', 24, 23], ['L', 4, 23], ['Z']]);
assert.equal(layerCommands[1].fillRule, 'nonzero');
assert.deepEqual([
  layerCommands[2].sourceX, layerCommands[2].sourceY,
  layerCommands[2].sourceWidth, layerCommands[2].sourceHeight,
  layerCommands[2].canvasWidth, layerCommands[2].canvasHeight,
  layerCommands[2].x, layerCommands[2].y,
  layerCommands[2].width, layerCommands[2].height,
  layerCommands[2].alpha,
], [2, 3, 16, 12, 32, 32, 8, 9, 24, 20, 0.5]);
assert.equal(layerCommands[2].commands[0].op, 'rect');
assert.equal(layerCommands[2].commands[0].color, '#00ff00');

const emptyPath = new CanvasRecorder(8, 8);
emptyPath.context.beginPath();
emptyPath.context.closePath();
emptyPath.context.fill();
assert.deepEqual(JSON.parse(emptyPath.toJSON()), [], 'closing an empty Canvas path is a no-op');

const gradientRecorder = new CanvasRecorder(64, 64);
const gradientContext = gradientRecorder.context;
const linearGradient = gradientContext.createLinearGradient(0, 0, 24, 0);
linearGradient.addColorStop(0.75, '#0000ff');
linearGradient.addColorStop(0.25, '#ff0000');
gradientContext.fillStyle = linearGradient;
gradientContext.fillRect(0, 0, 24, 24);
const radialGradient = gradientContext.createRadialGradient(12, 12, 2, 12, 12, 16);
radialGradient.addColorStop(0, 'rgba(255,0,0,0.5)');
radialGradient.addColorStop(1, '#000000');
gradientContext.fillStyle = radialGradient;
gradientContext.fillRect(24, 0, 24, 24);
const conicGradient = gradientContext.createConicGradient(Math.PI / 2, 24, 24);
conicGradient.addColorStop(0, '#ffffff');
conicGradient.addColorStop(1, '#000000');
gradientContext.fillStyle = conicGradient;
gradientContext.fillRect(0, 24, 24, 24);
const gradientCommands = JSON.parse(gradientRecorder.toJSON());
assert.equal(gradientCommands[0].gradient.type, 'linear');
assert.deepEqual(gradientCommands[0].gradient.args, [0, 0, 24, 0]);
assert.deepEqual(gradientCommands[0].gradient.stops, [
  { offset: 0.25, color: '#ff0000' }, { offset: 0.75, color: '#0000ff' },
]);
assert.deepEqual(gradientCommands[1].gradient.args, [12, 12, 2, 12, 12, 16]);
assert.equal(gradientCommands[2].gradient.type, 'conic');
assert.deepEqual(gradientCommands[2].gradient.args, [Math.PI / 2, 24, 24]);
assert.throws(() => gradientContext.createRadialGradient(0, 0, -1, 0, 0, 1), /radii cannot be negative/);
gradientContext.beginPath();
gradientContext.clip();
assert.deepEqual(JSON.parse(gradientRecorder.toJSON()).at(-1).segments, [],
  'an empty Canvas path clips out subsequent native drawing');

const selfDrawing = new CanvasRecorder(8, 8);
assert.throws(() => selfDrawing.context.drawImage(selfDrawing.canvas, 0, 0), /cannot draw itself/);

const snapshotSource = new CanvasRecorder(16, 16);
const snapshotTarget = new CanvasRecorder(32, 32);
snapshotSource.context.fillStyle = '#ff0000';
snapshotSource.context.fillRect(0, 0, 16, 16);
snapshotTarget.context.drawImage(snapshotSource.canvas, 0, 0);
snapshotSource.context.clearRect(0, 0, 16, 16);
snapshotSource.context.fillStyle = '#0000ff';
snapshotSource.context.fillRect(0, 0, 16, 16);
snapshotTarget.context.drawImage(snapshotSource.canvas, 16, 0);
const snapshots = JSON.parse(snapshotTarget.toJSON());
assert.equal(snapshots[0].commands[0].color, '#ff0000', 'drawImage captures the source content at call time');
assert.equal(snapshots[1].commands.at(-1).color, '#0000ff', 'later source changes do not rewrite earlier draws');

const accumulated = new CanvasRecorder(16, 16);
for (let frame = 0; frame < 20; frame++) {
  accumulated.context.fillStyle = frame % 2 ? '#ff0000' : '#0000ff';
  accumulated.context.fillRect(0, 0, 16, 16);
  accumulated.context.clearRect(0, 0, 16, 16);
}
accumulated.context.fillStyle = '#00ff00';
accumulated.context.fillRect(0, 0, 16, 16);
assert.deepEqual(JSON.parse(accumulated.toJSON()).map(command => command.op), ['clear', 'rect'],
  'a full-surface clear discards obsolete offscreen history');

const clippedClear = new CanvasRecorder(16, 16);
clippedClear.context.fillRect(0, 0, 16, 16);
clippedClear.context.save();
clippedClear.context.beginPath();
clippedClear.context.rect(0, 0, 8, 8);
clippedClear.context.clip();
clippedClear.context.clearRect(0, 0, 16, 16);
assert.equal(JSON.parse(clippedClear.toJSON())[0].op, 'rect',
  'a clipped clear preserves commands outside the clipped region');

const resized = new CanvasRecorder(16, 16);
resized.context.fillRect(0, 0, 16, 16);
resized.canvas.width = 24;
assert.equal(resized.context.fillStyle, '#000000', 'resizing resets Canvas drawing state');
assert.deepEqual(JSON.parse(resized.toJSON()), [], 'resizing clears the retained bitmap commands');

let tooDeep = new CanvasRecorder(1, 1);
let deepest = tooDeep;
for (let index = 0; index < 13; index++) {
  const parent = new CanvasRecorder(1, 1);
  parent.context.drawImage(deepest.canvas, 0, 0);
  deepest = parent;
}
assert.throws(() => deepest.toJSON(), /nesting exceeds 12 layers/);

const bounded = new CanvasRecorder(64, 64);
for (let index = 0; index < 10_000; index++) {
  bounded.append({ op: 'clear', color: '#000000' });
}
assert.throws(() => bounded.append({ op: 'clear', color: '#000000' }), /10000 commands/,
  'display-list construction stops at the Java parser command limit');

const payloadBounded = new CanvasRecorder(64, 64);
payloadBounded.context.font = '12px sans-serif';
const longLine = 'x'.repeat(16_384);
assert.throws(() => {
  for (let index = 0; index < 100; index++) payloadBounded.context.fillText(longLine, 0, index);
}, /1 MiB serialization limit/,
'display-list construction stops before producing a payload larger than Java accepts');
assert.ok(payloadBounded.toJSON().length <= 1_048_576,
  'the retained display list stays within its serialization budget after rejection');

const unicodePayloadBounded = new CanvasRecorder(64, 64);
unicodePayloadBounded.context.font = '12px sans-serif';
const multibyteLine = '界'.repeat(16_000);
assert.throws(() => {
  for (let index = 0; index < 50; index++) unicodePayloadBounded.context.fillText(multibyteLine, 0, index);
}, /1 MiB serialization limit/,
'the display-list budget counts UTF-8 bytes before JNI conversion');
assert.ok(Buffer.byteLength(unicodePayloadBounded.toJSON(), 'utf8') <= 1_048_576,
  'multibyte display-list text stays within the native bridge byte limit');

const pathBounded = new CanvasRecorder(64, 64);
pathBounded.context.beginPath();
pathBounded.context.moveTo(0, 0);
for (let index = 0; index < 4_095; index++) pathBounded.context.lineTo(index, index);
assert.throws(() => pathBounded.context.lineTo(4_096, 4_096), /4096 segments/,
  'path construction stops at the Java parser segment limit');
console.log('Android Canvas recording: paths, clips, offscreen layers, and serialization limits passed');
