import { CanvasRecorder } from '../android/engine/canvas-recorder.ts';
import { tryEncodeRecorder } from '../src/engine/graphics/portable-recorder-admission.ts';

export const width = 64, height = 48, generation = 23;
export function drawScene(ctx) {
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#f8fafc'; ctx.fillRect(0, 0, width, height);
  ctx.save();
  ctx.beginPath(); ctx.moveTo(8, 8); ctx.lineTo(48, 8); ctx.lineTo(48, 32);
  ctx.lineTo(8, 32); ctx.closePath(); ctx.clip();
  ctx.translate(12, 0); ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 4, 40, 24);
  ctx.resetTransform();
  ctx.beginPath(); ctx.moveTo(16, 12); ctx.lineTo(32, 12); ctx.lineTo(32, 24);
  ctx.lineTo(16, 24); ctx.closePath(); ctx.fillStyle = '#008000'; ctx.fill();
  ctx.clearRect(20, 16, 4, 4);
  ctx.restore();
  ctx.fillStyle = '#0000ff'; ctx.fillRect(52, 36, 8, 8);
}
export function makeFixture() {
  const recorder = new CanvasRecorder(width, height);
  drawScene(recorder.context);
  const result = tryEncodeRecorder(recorder.commands, generation, width, height);
  if (result.kind !== 'portable') throw new Error(result.reason);
  return { bytes: result.bytes, json: recorder.toJSON(), recorder };
}
