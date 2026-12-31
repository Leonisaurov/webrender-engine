import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AGDL, Op, decode, encode, identity } from '../src/engine/graphics/portable-display-list.ts';
import { tryEncodeRecorder } from '../src/engine/graphics/portable-recorder-admission.ts';
import { replayPortableCanvas2D } from '../src/engine/graphics/portable-canvas2d.ts';
import { makeFixture, generation, width, height } from './portable-graphics-fixture.mjs';
const frame = () => ({ generation, width, height, commands: [] });
const copy = b => b.slice();
function corrupt(bytes, offset, value) {
  const changed = copy(bytes); new DataView(changed.buffer, changed.byteOffset).setUint32(offset * 4, value, true); return changed;
}
function fails(bytes) { assert.throws(() => decode(bytes, generation, width, height), RangeError); }
const color = { op: 'define', id: 1, generation, argb: 0xff112233 };
const draw = { op: 'rect', id: 1, generation, rect: [1,2,3,4], matrix: identity };
const release = { op: 'release', id: 1, generation };
test('actual CanvasRecorder fixture admits same stable AGDL and JSON used by native test', () => {
  const f = makeFixture();
  const native = readFileSync(new URL('../android/browser/src/dev/aurora/browser/PortableGraphicsFixture.java', import.meta.url), 'utf8');
  assert.ok(native.includes('"' + Buffer.from(f.bytes).toString('hex') + '"'), 'native byte vector drift');
  assert.ok(native.includes(JSON.stringify(f.json)), 'native legacy reference drift');
  const decoded = decode(f.bytes, generation, width, height);
  assert.equal(decoded.commands.filter(c => c.op === 'release').length, 4);
  assert.deepEqual(encode(decoded), f.bytes);
});
test('bounded reusable scratch and frame ownership', () => {
  const f = makeFixture(), decoded = decode(f.bytes,generation,width,height);
  const scratch = new Uint8Array(2048);
  const result = encode(decoded,scratch); scratch.fill(0);
  assert.deepEqual(result,f.bytes);
  assert.throws(() => encode(decoded,new Uint8Array(32)), /capacity/);
});
test('header, length, capacity, unknown op and trailing corruption', () => {
  const b = makeFixture().bytes;
  for (const [offset,value] of [[0,0],[1,2],[2,1],[3,0],[3,10001],[4,24],[5,65],[6,49],[7,1],[8,99],[9,0xffffffff],[10,0x7fc00000]]) fails(corrupt(b,offset,value));
  fails(b.slice(0,-4)); fails(new Uint8Array(AGDL.maxBytes+4));
  const extra = new Uint8Array(b.length+4); extra.set(b); fails(extra);
  assert.throws(()=>decode(b,generation+1,width,height), /generation/);
  assert.throws(()=>decode(b,generation,width+1,height), /generation/);
});
test('resource identity, release, generation, duplicate, and alpha rejection', () => {
  for (const commands of [[draw],[color,release,draw],[color,release,color],[color,color],
    [color,{...draw,generation:generation+1}],[{...color,id:1025}],[{...color,argb:0x112233}],
    [color,{...release,generation:generation+1}]]) {
    assert.throws(()=>encode({...frame(),commands}),RangeError);
  }
});
test('save stack, geometry, path grammar and bounds', () => {
  for(const commands of [[{op:'restore'}],[{op:'save'}],Array.from({length:129},()=>({op:'save'})),
    [color,{...draw,rect:[0,0,-1,4]}],[color,{...draw,rect:[0,0,3,Infinity]}],
    [color,{...draw,matrix:[1e6,0,0,1e6,0,0]}],
    [{op:'clip',rule:'nonzero',segments:[['L',1,1]]}],
    [{op:'clip',rule:'evenodd',segments:[['M',1,1],['C',1,2,3,4,5]]}]]) {
    assert.throws(()=>encode({...frame(),commands}),RangeError);
  }
  const segments = [['M',0,0],['Q',2,4,6,8],['C',2,4,6,8,10,12],['Z']];
  const good = encode({...frame(),commands:[color,{op:'fill',id:1,generation,rule:'evenodd',segments},release]});
  assert.deepEqual(decode(good,generation,width,height).commands[1].segments,segments);
});
test('explicit whole-frame fallback for unsupported operations/effects and no silent success', () => {
  const {recorder} = makeFixture();
  const original = recorder.toJSON();
  for (const cmd of [{op:'text'}, {op:'rect',x:1,y:2,width:3,height:4,color:'#ffffff',alpha:0.5},
    {op:'rect',x:1,y:2,width:3,height:4,color:'#ffffff',gradient:{}},
    {op:'rect',x:1,y:2,width:3,height:4,color:'#ffffff',compositeOperation:'copy'},
    {op:'image'}, {op:'pixelData'}]) {
    const outcome = tryEncodeRecorder([...recorder.commands,cmd],generation,width,height);
    assert.equal(outcome.kind,'legacy'); assert.ok(outcome.reason);
  }
  assert.equal(recorder.toJSON(),original);
});
test('malformed or wrong-size frames do not touch a Canvas context', () => {
  const f = makeFixture();
  const ctx = new Proxy({canvas:{width,height}},{get(t,k){if(k==='canvas')return t.canvas;throw Error('draw during preflight');}});
  assert.throws(()=>replayPortableCanvas2D(ctx,corrupt(f.bytes,8,99),generation),RangeError);
  assert.throws(()=>replayPortableCanvas2D(ctx,f.bytes,generation+1),RangeError);
});
