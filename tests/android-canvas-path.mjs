import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';

const source = await readFile('android/engine/canvas-recorder.ts', 'utf8');
const { code } = await transform(source, { loader: 'ts', format: 'esm' });
const moduleUrl = `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const { CanvasPath2D, CanvasRecorder } = await import(moduleUrl);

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

const transformedStrokeRecorder = new CanvasRecorder(64, 64);
const transformedStrokeContext = transformedStrokeRecorder.context;
transformedStrokeContext.scale(2, 2);
transformedStrokeContext.setLineDash([3, 2]);
transformedStrokeContext.lineDashOffset = 1;
transformedStrokeContext.lineWidth = 2;
transformedStrokeContext.beginPath();
transformedStrokeContext.moveTo(1, 1);
transformedStrokeContext.lineTo(8, 1);
transformedStrokeContext.stroke();
const transformedStroke = JSON.parse(transformedStrokeRecorder.toJSON())[0];
assert.equal(transformedStroke.width, 4, 'uniformly scaled Path2D strokes scale their width');
assert.deepEqual(transformedStroke.lineDash, [6, 4], 'uniformly scaled Path2D strokes scale dash lengths');
assert.equal(transformedStroke.lineDashOffset, 2, 'uniformly scaled Path2D strokes scale their dash offset');

const independentPath = new CanvasPath2D();
independentPath.rect(2, 3, 10, 8);
const independentRecorder = new CanvasRecorder(48, 32);
const independentContext = independentRecorder.context;
independentContext.translate(10, 0);
assert.equal(independentContext.isPointInPath(independentPath, 13, 5), true,
  'Path2D hit-testing applies the context transform to the path, not the query point');
assert.equal(independentContext.isPointInPath(independentPath, 3, 5), false);
independentContext.lineWidth = 4;
assert.equal(independentContext.isPointInStroke(independentPath, 12, 8), true,
  'Path2D stroke hit-testing includes the active context transform');
independentContext.fill(independentPath, 'evenodd');
assert.deepEqual(JSON.parse(independentRecorder.toJSON())[0].segments, [
  ['M', 12, 3], ['L', 22, 3], ['L', 22, 11], ['L', 12, 11], ['Z'],
]);
assert.equal(JSON.parse(independentRecorder.toJSON())[0].fillRule, 'evenodd');

const currentHitTest = new CanvasRecorder(32, 32);
currentHitTest.context.translate(8, 6);
currentHitTest.context.beginPath();
currentHitTest.context.rect(2, 2, 8, 8);
assert.equal(currentHitTest.context.isPointInPath(12, 10), true,
  'current-path hit-testing uses the path transformed when its points were recorded');
assert.equal(currentHitTest.context.isPointInPath(20, 16), false,
  'current-path hit-testing leaves canvas-space query points unchanged');

const resetCanvas = new CanvasRecorder(12, 9);
const resetContext = resetCanvas.context;
resetContext.fillStyle = '#00ff00';
resetContext.globalAlpha = 0.4;
resetContext.translate(4, 5);
resetContext.beginPath();
resetContext.rect(0, 0, 4, 4);
resetContext.fill();
assert.deepEqual(resetContext.getContextAttributes(), {
  alpha: true, desynchronized: false, colorSpace: 'srgb', willReadFrequently: false,
});
resetContext.reset();
assert.equal(resetContext.canvas.width, 12, 'reset preserves the canvas width');
assert.equal(resetContext.canvas.height, 9, 'reset preserves the canvas height');
assert.equal(resetContext.fillStyle, '#000000', 'reset restores Canvas drawing defaults');
assert.equal(resetContext.globalAlpha, 1, 'reset restores compositing state');
assert.deepEqual(resetContext.getTransform(), { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
  'reset returns the current transform to identity');
assert.deepEqual(JSON.parse(resetCanvas.toJSON()), [], 'reset clears the recorded bitmap');

const lineDashRecorder = new CanvasRecorder(64, 32);
const lineDashContext = lineDashRecorder.context;
lineDashContext.setLineDash([4, 2, 6]);
assert.deepEqual(lineDashContext.getLineDash(), [4, 2, 6, 4, 2, 6], 'odd dash arrays repeat to an even pattern');
const returnedDash = lineDashContext.getLineDash();
returnedDash[0] = 99;
assert.deepEqual(lineDashContext.getLineDash(), [4, 2, 6, 4, 2, 6], 'getLineDash returns a copy');
lineDashContext.lineDashOffset = -3.5;
lineDashContext.beginPath();
lineDashContext.moveTo(2, 8);
lineDashContext.lineTo(58, 8);
lineDashContext.stroke();
lineDashContext.save();
lineDashContext.setLineDash([8, 4]);
lineDashContext.lineDashOffset = 5;
lineDashContext.strokeRect(2, 14, 56, 8);
lineDashContext.restore();
lineDashContext.strokeRect(2, 25, 56, 4);
assert.deepEqual(lineDashContext.getLineDash(), [4, 2, 6, 4, 2, 6], 'save and restore preserve dash state');
assert.equal(lineDashContext.lineDashOffset, -3.5, 'save and restore preserve the dash offset');
lineDashContext.setLineDash([]);
assert.deepEqual(lineDashContext.getLineDash(), [], 'an empty dash array disables dashing');
lineDashContext.setLineDash([0, 0]);
assert.deepEqual(lineDashContext.getLineDash(), [], 'an all-zero pattern disables dashing');
for (const invalidDash of [[-1, 2], [Number.NaN, 2], [Number.POSITIVE_INFINITY, 2], [Number.MAX_VALUE, Number.MAX_VALUE]]) {
  assert.throws(() => lineDashContext.setLineDash(invalidDash), RangeError,
    `invalid pattern ${String(invalidDash)} throws`);
  assert.deepEqual(lineDashContext.getLineDash(), [], 'invalid patterns leave the active dash unchanged');
}
assert.throws(() => lineDashContext.setLineDash([1_000_001, 1]), RangeError,
  'dash intervals stay inside the native Canvas range');
lineDashContext.setLineDash([8, 4]);
lineDashContext.lineDashOffset = 5;
const lineDashCommands = JSON.parse(lineDashRecorder.toJSON());
assert.deepEqual(lineDashCommands[0].lineDash, [4, 2, 6, 4, 2, 6]);
assert.equal(lineDashCommands[0].lineDashOffset, -3.5);
const lineCommands = lineDashCommands.filter(command => command.op === 'line');
assert.deepEqual(lineCommands[0].lineDash, [8, 4], 'strokeRect lines serialize the current pattern');
assert.equal(lineCommands[0].lineDashOffset, 5);
assert.deepEqual(lineCommands[4].lineDash, [4, 2, 6, 4, 2, 6], 'restore applies to later strokeRect edges');
assert.equal(lineCommands[4].lineDashOffset, -3.5);
const largeOffset = new CanvasRecorder(16, 16);
largeOffset.context.setLineDash([8, 8]);
largeOffset.context.lineDashOffset = 1_000_001;
largeOffset.context.strokeRect(0, 0, 12, 12);
assert.equal(JSON.parse(largeOffset.toJSON())[0].lineDashOffset, 1,
  'serialized offsets are reduced modulo the repeating dash period');
lineDashRecorder.canvas.width = 32;
assert.deepEqual(lineDashContext.getLineDash(), [], 'resizing resets the dash pattern');
assert.equal(lineDashContext.lineDashOffset, 0, 'resizing resets the dash offset');

const styledTextRecorder = new CanvasRecorder(160, 96);
const styledTextContext = styledTextRecorder.context;
styledTextContext.font = '20px sans-serif';
styledTextContext.letterSpacing = '2.5px';
styledTextContext.fontStretch = 'expanded';
styledTextContext.fillText('AURORA', 8, 28);
styledTextContext.save();
styledTextContext.letterSpacing = '0px';
styledTextContext.fontStretch = 'condensed';
styledTextContext.fillText('AURORA', 8, 56);
styledTextContext.restore();
styledTextContext.fillText('AURORA', 8, 84);
styledTextContext.strokeStyle = '#ff0000';
styledTextContext.lineWidth = 2;
styledTextContext.strokeText('OUTLINE', 8, 94, 48);
const styledTextCommands = JSON.parse(styledTextRecorder.toJSON());
const textCommands = styledTextCommands.filter(command => command.op === 'text');
assert.equal(textCommands[0].letterSpacing, 2.5, 'fillText serializes CSS pixel letter spacing');
assert.equal(textCommands[0].fontStretch, 'expanded', 'fillText serializes font stretch');
assert.equal(textCommands[1].letterSpacing, 0);
assert.equal(textCommands[1].fontStretch, 'condensed');
assert.equal(textCommands[2].letterSpacing, 2.5, 'save and restore preserve letter spacing');
assert.equal(textCommands[2].fontStretch, 'expanded', 'save and restore preserve font stretch');
assert.equal(textCommands[3].textStroke, true, 'strokeText records an outlined text command');
assert.equal(textCommands[3].color, '#ff0000', 'strokeText uses strokeStyle without changing fillStyle');
assert.equal(textCommands[3].strokeWidth, 2, 'strokeText records the active line width');
assert.equal(textCommands[3].maxWidth, 48, 'fillText and strokeText preserve a supplied maxWidth');
assert.equal(styledTextContext.letterSpacing, '2.5px');
assert.equal(styledTextContext.fontStretch, 'expanded');

const transformRecorder = new CanvasRecorder(64, 64);
const transformContext = transformRecorder.context;
const transformSource = new CanvasRecorder(4, 4);
transformContext.translate(20, 10);
transformContext.rotate(Math.PI / 2);
transformContext.fillRect(1, 2, 5, 8);
transformContext.fillText('R', 3, 12);
transformContext.strokeRect(0, 0, 8, 8);
transformContext.drawImage(transformSource.canvas, 2, 4, 6, 7);
transformContext.clearRect(1, 2, 3, 4);
const transformed = JSON.parse(transformRecorder.toJSON());
for (const command of transformed) {
  assert.ok(Math.abs(command.transform[0]) < 1e-10 && command.transform[1] === 1
    && command.transform[2] === -1 && Math.abs(command.transform[3]) < 1e-10
    && command.transform[4] === 20 && command.transform[5] === 10,
  `${command.op} retains its affine transform`);
}
assert.deepEqual([transformed[0].x, transformed[0].y, transformed[0].width, transformed[0].height],
  [1, 2, 5, 8], 'fillRect preserves local geometry for native matrix rendering');
assert.deepEqual([transformed[1].x, transformed[1].y], [3, 12], 'text keeps its local baseline under rotation');
assert.deepEqual([transformed[7].x, transformed[7].y, transformed[7].width, transformed[7].height],
  [1, 2, 3, 4], 'clearRect preserves its local bounds under rotation');

const miterRecorder = new CanvasRecorder(32, 32);
const miterContext = miterRecorder.context;
miterContext.miterLimit = 3;
miterContext.beginPath(); miterContext.moveTo(2, 2); miterContext.lineTo(8, 8); miterContext.stroke();
miterContext.save();
miterContext.miterLimit = 7;
miterContext.beginPath(); miterContext.moveTo(2, 10); miterContext.lineTo(8, 16); miterContext.stroke();
miterContext.restore();
miterContext.beginPath(); miterContext.moveTo(2, 18); miterContext.lineTo(8, 24); miterContext.stroke();
assert.deepEqual(JSON.parse(miterRecorder.toJSON()).filter(command => command.op === 'path')
  .map(command => command.miterLimit), [3, 7, 3], 'miterLimit is saved and restored on Canvas state');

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

const roundedRect = new CanvasRecorder(80, 40);
roundedRect.context.beginPath();
roundedRect.context.roundRect(4, 6, 20, 12, [2, { x: 4, y: 3 }, 1, 0]);
roundedRect.context.fill();
const roundedSegments = JSON.parse(roundedRect.toJSON())[0].segments;
assert.deepEqual(roundedSegments[0], ['M', 6, 6], 'roundRect starts after the top-left radius');
assert.deepEqual(roundedSegments[1], ['L', 20, 6], 'roundRect follows its top edge');
assert.deepEqual(roundedSegments.at(-1), ['Z'], 'roundRect closes its path');
assert.ok(roundedSegments.some(segment => (segment[0] === 'L'
  && Math.abs(segment[1] - 24) < 1e-8 && Math.abs(segment[2] - 9) < 1e-8)
  || (segment[0] === 'C' && Math.abs(segment[5] - 24) < 1e-8 && Math.abs(segment[6] - 9) < 1e-8)),
  'roundRect uses independent horizontal and vertical corner radii');
assert.throws(() => roundedRect.context.roundRect(0, 0, 10, 10, -1), RangeError,
  'negative roundRect radii are rejected');
assert.throws(() => roundedRect.context.roundRect(0, 0, 10, 10, [1, 2, 3, 4, 5]), RangeError,
  'roundRect accepts no more than four radii');

const arcTo = new CanvasRecorder(40, 40);
arcTo.context.beginPath();
arcTo.context.moveTo(0, 0);
arcTo.context.arcTo(10, 0, 10, 10, 5);
arcTo.context.stroke();
const arcToSegments = JSON.parse(arcTo.toJSON())[0].segments;
assert.deepEqual(arcToSegments[0], ['M', 0, 0]);
assert.ok(Math.abs(arcToSegments[1][1] - 5) < 1e-8 && Math.abs(arcToSegments[1][2]) < 1e-8,
  'arcTo reaches the first tangent point');
const lastArcPoint = arcToSegments.at(-1);
assert.ok(Math.abs(lastArcPoint.at(-2) - 10) < 1e-8 && Math.abs(lastArcPoint.at(-1) - 5) < 1e-8,
  'arcTo reaches the second tangent point');
assert.ok(arcToSegments.some(([op]) => op === 'C'), 'arcTo records a cubic curve rather than sampled line segments');

const transformedArcTo = new CanvasRecorder(40, 40);
transformedArcTo.context.scale(2, 3);
transformedArcTo.context.beginPath();
transformedArcTo.context.moveTo(0, 0);
transformedArcTo.context.arcTo(10, 0, 10, 10, 5);
transformedArcTo.context.stroke();
const transformedArcSegments = JSON.parse(transformedArcTo.toJSON())[0].segments;
assert.ok(Math.abs(transformedArcSegments[1][1] - 10) < 1e-8 && Math.abs(transformedArcSegments[1][2]) < 1e-8,
  'arcTo applies the active nonuniform transform');
const transformedLastArcPoint = transformedArcSegments.at(-1);
assert.ok(Math.abs(transformedLastArcPoint.at(-2) - 20) < 1e-8 && Math.abs(transformedLastArcPoint.at(-1) - 15) < 1e-8,
  'the transformed arc ends at the transformed second tangent point');

const canvasState = new CanvasRecorder(32, 32);
const canvasStateContext = canvasState.context;
canvasStateContext.globalCompositeOperation = 'multiply';
canvasStateContext.imageSmoothingEnabled = false;
canvasStateContext.imageSmoothingQuality = 'high';
canvasStateContext.fillRect(0, 0, 8, 8);
canvasStateContext.globalCompositeOperation = 'not-a-composite-operation';
assert.equal(canvasStateContext.globalCompositeOperation, 'multiply',
  'unsupported composite operation values leave the previous value in place');
canvasStateContext.drawImage({ __auroraAndroidImageId: 'a'.repeat(64), width: 8, height: 8 }, 8, 0);
canvasStateContext.save();
canvasStateContext.globalCompositeOperation = 'screen';
canvasStateContext.imageSmoothingEnabled = true;
canvasStateContext.restore();
const canvasStateCommands = JSON.parse(canvasState.toJSON());
assert.equal(canvasStateCommands[0].compositeOperation, 'multiply',
  'drawing commands capture the selected Canvas composite mode');
assert.equal(canvasStateCommands[1].compositeOperation, 'multiply');
assert.equal(canvasStateCommands[1].imageSmoothingEnabled, false,
  'raster drawing captures imageSmoothingEnabled');
assert.equal(canvasStateCommands[1].imageSmoothingQuality, 'high',
  'raster drawing captures the selected image smoothing quality');
assert.equal(canvasStateContext.globalCompositeOperation, 'multiply',
  'Canvas save and restore preserve composite state');
assert.equal(canvasStateContext.imageSmoothingEnabled, false,
  'Canvas save and restore preserve image smoothing state');
assert.equal(canvasStateContext.imageSmoothingQuality, 'high',
  'Canvas save and restore preserve image smoothing quality');

const canvasEffectRecorder = new CanvasRecorder(48, 32);
const canvasEffectContext = canvasEffectRecorder.context;
canvasEffectContext.filter = 'grayscale(100%) brightness(125%)';
canvasEffectContext.shadowBlur = 8;
canvasEffectContext.shadowColor = '#123456';
canvasEffectContext.shadowOffsetX = 3;
canvasEffectContext.shadowOffsetY = -2;
canvasEffectContext.fillRect(0, 0, 12, 12);
canvasEffectContext.save();
canvasEffectContext.filter = 'invert(1)';
canvasEffectContext.shadowBlur = 200;
canvasEffectContext.fillRect(16, 0, 12, 12);
canvasEffectContext.restore();
canvasEffectContext.filter = 'url(#page-filter)';
canvasEffectContext.fillRect(32, 0, 12, 12);
const canvasEffectCommands = JSON.parse(canvasEffectRecorder.toJSON()).filter(command => command.op === 'rect');
assert.equal(canvasEffectCommands[0].canvasFilter, 'grayscale(100%) brightness(125%)');
assert.equal(canvasEffectCommands[0].shadowBlur, 8);
assert.equal(canvasEffectCommands[0].shadowColor, '#123456');
assert.equal(canvasEffectCommands[0].shadowOffsetX, 3);
assert.equal(canvasEffectCommands[0].shadowOffsetY, -2);
assert.equal(canvasEffectCommands[1].canvasFilter, 'invert(1)', 'Canvas filters participate in save and restore');
assert.equal(canvasEffectCommands[1].shadowBlur, 8, 'Canvas shadows participate in save and restore');
assert.equal(canvasEffectCommands[2].canvasFilter, 'grayscale(100%) brightness(125%)',
  'invalid filter assignments leave the current Canvas filter unchanged');
assert.equal(canvasEffectContext.shadowBlur, 8, 'out-of-range shadow blur leaves the active value unchanged');

const pixelDataRecorder = new CanvasRecorder(16, 16);
const pixelDataContext = pixelDataRecorder.context;
const pixelData = pixelDataContext.createImageData(2, 1);
assert.equal(pixelData.data.length, 8, 'createImageData allocates an RGBA byte buffer');
pixelData.data.set([255, 0, 0, 255, 0, 0, 255, 255]);
pixelDataContext.scale(3, 2);
pixelDataContext.globalAlpha = 0.25;
pixelDataContext.filter = 'invert(1)';
pixelDataContext.putImageData(pixelData, 5, 6, 1, 0, -1, 1);
const pixelWrite = JSON.parse(pixelDataRecorder.toJSON())[0];
assert.equal(pixelWrite.op, 'pixelData');
assert.equal(pixelWrite.x, 5, 'putImageData ignores the active transform');
assert.equal(pixelWrite.y, 6, 'putImageData keeps integer destination coordinates');
assert.equal(pixelWrite.sourceWidth, 1, 'putImageData normalizes a negative dirty width');
assert.equal(pixelWrite.pixels.length, 12, 'putImageData uses bounded base64 bytes in the display list');
assert.equal('alpha' in pixelWrite, false, 'putImageData ignores global alpha and filters');
assert.throws(() => pixelDataContext.createImageData(512, 512), RangeError,
  'createImageData rejects buffers above the Android allocation limit');

let readbackArguments = null;
const pixelReadRecorder = new CanvasRecorder(4, 3, (...args) => {
  readbackArguments = args.slice(1);
  return '/wAA/w==';
});
pixelReadRecorder.context.fillRect(0, 0, 1, 1);
assert.deepEqual(Array.from(pixelReadRecorder.context.getImageData(0, 0, 1, 1).data), [255, 0, 0, 255],
  'getImageData decodes the native RGBA readback');
assert.deepEqual(readbackArguments, [0, 0, 1, 1, 4, 3], 'Canvas readback includes source canvas bounds');
pixelReadRecorder.context.drawImage({ naturalWidth: 1, naturalHeight: 1,
  __auroraAndroidImageId: 'a'.repeat(64) }, 0, 0);
assert.throws(() => pixelReadRecorder.context.getImageData(0, 0, 1, 1),
  error => error.name === 'SecurityError', 'external image pixels are conservatively tainted');
pixelReadRecorder.canvas.width = pixelReadRecorder.canvas.width;
assert.equal(pixelReadRecorder.commands.length, 0, 'setting the current Canvas width resets its bitmap and command state');
assert.doesNotThrow(() => pixelReadRecorder.context.getImageData(0, 0, 1, 1),
  'resizing clears Canvas origin taint as well as the drawing buffer');

const patternTile = new CanvasRecorder(2, 3);
patternTile.context.fillStyle = '#f00';
patternTile.context.fillRect(0, 0, 2, 3);
const patternRecorder = new CanvasRecorder(24, 12);
const canvasPattern = patternRecorder.context.createPattern(patternTile.canvas, 'repeat-x');
assert.ok(canvasPattern, 'offscreen Canvas sources produce CanvasPattern objects');
canvasPattern.setTransform({ a: 2, b: 0, c: 0, d: 2, e: 3, f: 4 });
patternRecorder.context.fillStyle = canvasPattern;
patternRecorder.context.fillRect(0, 0, 24, 12);
const patternCommand = JSON.parse(patternRecorder.toJSON())[0];
assert.equal(patternCommand.color, 'transparent');
assert.deepEqual(patternCommand.pattern.transform, [2, 0, 0, 2, 3, 4]);
assert.equal(patternCommand.pattern.repetition, 'repeat-x');
assert.equal(patternCommand.pattern.width, 2);
assert.equal(patternCommand.pattern.height, 3);
assert.equal(patternCommand.pattern.commands[0].color, '#f00',
  'CanvasPattern retains the bounded offscreen display list used as its tile');
assert.throws(() => patternRecorder.context.createPattern(patternTile.canvas, 'diagonal'), TypeError,
  'CanvasPattern rejects an invalid repetition mode');
const imagePatternRecorder = new CanvasRecorder(16, 8);
const imagePattern = imagePatternRecorder.context.createPattern({
  __auroraAndroidImageId: 'b'.repeat(64), naturalWidth: 4, naturalHeight: 2,
}, 'repeat');
imagePatternRecorder.context.strokeStyle = imagePattern;
imagePatternRecorder.context.beginPath();
imagePatternRecorder.context.moveTo(0, 4);
imagePatternRecorder.context.lineTo(16, 4);
imagePatternRecorder.context.stroke();
assert.equal(JSON.parse(imagePatternRecorder.toJSON())[0].pattern.imageId, 'b'.repeat(64),
  'native raster Image IDs can be used as pattern tiles');

console.log('Android Canvas recording: paths, clips, offscreen layers, and serialization limits passed');
