import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
  entryPoints: ['android/engine/text-backend.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'es2020',
  write: false,
  logLevel: 'silent',
});
const moduleUrl = `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].contents).toString('base64')}`;
const { createAndroidTextBackend } = await import(moduleUrl);

const digits = [5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
const requests = [];
const nativeMeasure = requestJson => {
  const request = JSON.parse(requestJson);
  requests.push(request);
  if (request.kind === 'font') {
    return JSON.stringify({
      ascent: 11,
      descent: 3,
      lineHeight: 17,
      xHeight: 8,
      tabularDigitAdvance: Math.max(...digits),
      digitWidths: digits,
    });
  }
  const width = Array.from(request.text).reduce((sum, character) => {
    const index = character.charCodeAt(0) - 48;
    return sum + (index >= 0 && index < 10 ? digits[index] : 9);
  }, 0) + Math.max(0, Array.from(request.text).length - 1) * request.letterSpacing;
  return JSON.stringify({ width });
};
const style = {
  family: 'Roboto, sans-serif', size: 16, weight: 400, style: 'normal',
  letterSpacing: 0, fontVariantNumeric: 'tabular-nums',
};

const backend = createAndroidTextBackend(nativeMeasure);
assert.equal(backend.measureText('123', style), 42,
  'tabular digits replace each natural advance with the native maximum digit advance');
assert.equal(backend.measureText('123', style), 42, 'identical runs use the per-backend cache');
assert.equal(requests.filter(request => request.kind === 'measure').length, 1);
assert.deepEqual(backend.fontMetrics(style), { ascent: 11, descent: 3, lineHeight: 17, xHeight: 8 });
assert.equal(backend.tabularDigitAdvance(style), 14);
assert.equal(requests.filter(request => request.kind === 'font').length, 1,
  'font metrics and tabular widths share one native style measurement');

const spacedStyle = { ...style, letterSpacing: 1 };
assert.equal(backend.measureText('123', spacedStyle), 44,
  'native letter spacing remains in addition to the tabular digit replacement');
assert.equal(requests.length, 3, 'font metrics are shared while different letter spacing has a distinct run key');
assert.equal(requests[1].family, 'Roboto, sans-serif');
assert.equal(requests[1].fontStretch, 'normal');

let cappedCalls = 0;
const capped = createAndroidTextBackend(payload => {
  cappedCalls++;
  const request = JSON.parse(payload);
  return request.kind === 'measure' ? JSON.stringify({ width: 7 }) : 'null';
}, { maxNativeCalls: 1 });
assert.equal(capped.measureText('first', { ...style, fontVariantNumeric: 'normal' }), 7);
assert.equal(capped.measureText('second', { ...style, fontVariantNumeric: 'normal' }), 6 * 16 * 0.54,
  'once the local bridge budget is exhausted later text falls back to a bounded estimate');
assert.equal(cappedCalls, 1);

let failedBridgeCalls = 0;
const failedBridge = createAndroidTextBackend(() => {
  failedBridgeCalls++;
  return 'null';
});
const fallback = failedBridge.measureText('abc', { ...style, fontVariantNumeric: 'normal' });
assert.equal(fallback, 3 * 16 * 0.54);
failedBridge.measureText('different', { ...style, fontVariantNumeric: 'normal' });
assert.equal(failedBridgeCalls, 1, 'a rejected native response disables repeated JNI traffic');

let oversizedCalls = 0;
const bounded = createAndroidTextBackend(() => {
  oversizedCalls++;
  return JSON.stringify({ width: 1 });
});
bounded.measureText('x'.repeat(4_097), { ...style, fontVariantNumeric: 'normal' });
assert.equal(oversizedCalls, 0, 'oversized text is never copied across JNI');

console.log('Android native Paint text backend, cache and fallback checks passed');
