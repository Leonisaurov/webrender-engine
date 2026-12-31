/**
 * Experimental AGDL/1 wire contract; not selected by the production renderer.
 * Little-endian u32 words, with IEEE-754 binary32 geometry. No native objects.
 */
export const AGDL = Object.freeze({
  magic: 0x4c444741, version: 1, headerWords: 8, maxBytes: 1_048_576,
  maxRecords: 10_000, maxResources: 1024, maxDepth: 128,
  maxSegments: 4096, maxTotalSegments: 16_384, maxDimension: 4096,
  maxPixels: 8_388_608, coordinate: 1_000_000,
});
export const Op = Object.freeze({ Define: 1, Release: 2, Clear: 3, Rect: 4, Fill: 5, Clip: 6, Save: 7, Restore: 8 });
const verbs = ['M', 'L', 'Q', 'C', 'Z'] as const;
type Verb = typeof verbs[number];
const counts = [2, 2, 4, 6, 0];
export type Segment = readonly [Verb, ...number[]];
export type Matrix = readonly [number, number, number, number, number, number];
export type Rect = readonly [number, number, number, number];
export const identity: Matrix = Object.freeze([1, 0, 0, 1, 0, 0]);
export type Cmd =
  | { op: 'define'; id: number; generation: number; argb: number }
  | { op: 'release'; id: number; generation: number }
  | { op: 'clear'; rect: Rect; matrix: Matrix }
  | { op: 'rect'; id: number; generation: number; rect: Rect; matrix: Matrix }
  | { op: 'fill'; id: number; generation: number; rule: 'nonzero' | 'evenodd'; segments: readonly Segment[] }
  | { op: 'clip'; rule: 'nonzero' | 'evenodd'; segments: readonly Segment[] }
  | { op: 'save' | 'restore' };
export type Frame = { generation: number; width: number; height: number; commands: readonly Cmd[] };
const fail = (message: string): never => { throw new RangeError('AGDL/1: ' + message); };
function integer(n: number, min: number, max: number): number {
  if (!Number.isInteger(n) || n < min || n > max) fail('integer out of range');
  return n;
}
function geometry(n: number): number {
  if (!Number.isFinite(n) || Math.abs(n) > AGDL.coordinate) fail('non-finite or excessive geometry');
  return Math.fround(n);
}
function frameHeader(generation: number, width: number, height: number) {
  integer(generation, 1, 0x7fffffff);
  integer(width, 1, AGDL.maxDimension); integer(height, 1, AGDL.maxDimension);
  if (width * height > AGDL.maxPixels) fail('surface pixel budget');
}
function rectBounds(r: Rect, m: Matrix): void {
  if (r[2] < 0 || r[3] < 0) fail('negative rectangle');
  for (const x of [r[0], r[0] + r[2]]) for (const y of [r[1], r[1] + r[3]]) {
    geometry(m[0] * x + m[2] * y + m[4]); geometry(m[1] * x + m[3] * y + m[5]);
  }
}
function ruleWord(rule: 'nonzero' | 'evenodd') {
  if (rule !== 'nonzero' && rule !== 'evenodd') fail('fill rule');
  return rule === 'evenodd' ? 1 : 0;
}
function decodeRule(n: number): 'nonzero' | 'evenodd' {
  if (n > 1) fail('fill rule');
  return n === 1 ? 'evenodd' : 'nonzero';
}
function ref(id: number, gen: number, generation: number): void {
  integer(id, 1, AGDL.maxResources);
  if (gen !== generation) fail('stale resource generation');
}
/** Encoder uses a bounded, caller-owned scratch buffer. Return is a detached copy. */
export function encode(frame: Frame, scratch?: Uint8Array): Uint8Array {
  frameHeader(frame.generation, frame.width, frame.height);
  integer(frame.commands.length, 0, AGDL.maxRecords);
  if (scratch && (!(scratch.buffer instanceof ArrayBuffer) || scratch.byteLength > AGDL.maxBytes ||
      scratch.byteLength < 32 || scratch.byteLength % 4)) fail('scratch capacity');
  const bytes = scratch ?? new Uint8Array(AGDL.maxBytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let cursor = AGDL.headerWords;
  const u = (n: number) => {
    if (cursor >= bytes.byteLength / 4) fail('frame capacity');
    view.setUint32(cursor++ * 4, integer(n, 0, 0xffffffff), true);
  };
  const f = (n: number) => {
    if (cursor >= bytes.byteLength / 4) fail('frame capacity');
    view.setFloat32(cursor++ * 4, geometry(n), true);
  };
  const path = (segments: readonly Segment[]) => {
    integer(segments.length, 1, AGDL.maxSegments);
    u(segments.length);
    for (const s of segments) {
      const v = verbs.indexOf(s[0]);
      if (v < 0 || s.length !== counts[v] + 1) fail('path segment arity');
      u(v);
      for (let i = 0; i < 6; ++i) f(i < counts[v] ? s[i + 1] as number : 0);
    }
  };
  for (const c of frame.commands) {
    const start = cursor;
    switch (c.op) {
      case 'define': u(Op.Define); u(0); u(c.id); u(c.generation); u(c.argb); break;
      case 'release': u(Op.Release); u(0); u(c.id); u(c.generation); break;
      case 'clear': case 'rect':
        u(c.op === 'clear' ? Op.Clear : Op.Rect); u(0);
        if (c.op === 'rect') { u(c.id); u(c.generation); }
        if (c.rect.length !== 4 || c.matrix.length !== 6) fail('rectangle/matrix arity');
        for (const x of c.rect) f(x); for (const x of c.matrix) f(x);
        break;
      case 'fill': case 'clip':
        u(c.op === 'fill' ? Op.Fill : Op.Clip); u(0);
        if (c.op === 'fill') { u(c.id); u(c.generation); }
        u(ruleWord(c.rule)); path(c.segments); break;
      case 'save': case 'restore': u(c.op === 'save' ? Op.Save : Op.Restore); u(0); break;
      default: fail('unknown operation');
    }
    view.setUint32((start + 1) * 4, cursor - start - 2, true);
  }
  const header = [AGDL.magic, AGDL.version, cursor, frame.commands.length, frame.generation, frame.width, frame.height, 0];
  header.forEach((n, i) => view.setUint32(i * 4, n, true));
  const owned = bytes.slice(0, cursor * 4);
  // Validate exactly the bytes that will cross the boundary, including float rounding.
  decode(owned, frame.generation, frame.width, frame.height);
  return owned;
}
/** Complete preflight. No draw calls, pointers or externally owned resources. */
export function decode(bytes: Uint8Array, generation: number, width: number, height: number): Frame {
  frameHeader(generation, width, height);
  if (!(bytes instanceof Uint8Array) || !(bytes.buffer instanceof ArrayBuffer) ||
      bytes.byteLength < 32 || bytes.byteLength > AGDL.maxBytes || bytes.byteLength % 4 !== 0) fail('invalid frame size');
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.byteLength / 4;
  const at = (i: number) => v.getUint32(i * 4, true);
  if (at(0) !== AGDL.magic || at(1) !== AGDL.version || at(2) !== end || at(7) !== 0 ||
      at(4) !== generation || at(5) !== width || at(6) !== height) fail('header or surface generation mismatch');
  const count = integer(at(3), 0, AGDL.maxRecords);
  let cursor = AGDL.headerWords, limit = end, depth = 0, totalSegments = 0;
  const commands: Cmd[] = [], live = new Set<number>(), seen = new Set<number>();
  const u = () => { if (cursor >= limit) fail('truncated record'); return at(cursor++); };
  const f = () => { if (cursor >= limit) fail('truncated record'); return geometry(v.getFloat32(cursor++ * 4, true)); };
  const resource = (requireLive: boolean) => {
    const id = u(), gen = u(); ref(id, gen, generation);
    if (requireLive && !live.has(id)) fail('released/undefined resource');
    return { id, generation: gen };
  };
  const readPath = (): Segment[] => {
    const n = integer(u(), 1, AGDL.maxSegments);
    totalSegments += n;
    if (totalSegments > AGDL.maxTotalSegments || limit - cursor !== n * 7) fail('path budget or length');
    const segments: Segment[] = [];
    for (let i = 0; i < n; ++i) {
      const verb = integer(u(), 0, verbs.length - 1);
      if (i === 0 && verb !== 0) fail('path must start with move');
      const values: number[] = [];
      for (let j = 0; j < 6; ++j) {
        if (j < counts[verb]) values.push(f());
        else if (u() !== 0) fail('reserved path word');
      }
      segments.push([verbs[verb], ...values]);
    }
    return segments;
  };
  for (let i = 0; i < count; ++i) {
    limit = end;
    const op = u(), length = u();
    if (length > end - cursor) fail('record length exceeds frame');
    limit = cursor + length;
    switch (op) {
      case Op.Define: {
        const r = resource(false), argb = u();
        if (seen.has(r.id) || (argb >>> 24) !== 255) fail('duplicate resource or non-opaque color');
        live.add(r.id); seen.add(r.id); commands.push({ op: 'define', ...r, argb }); break;
      }
      case Op.Release: { const r = resource(true); live.delete(r.id); commands.push({ op: 'release', ...r }); break; }
      case Op.Clear: case Op.Rect: {
        const r = op === Op.Rect ? resource(true) : null;
        const rect: Rect = [f(), f(), f(), f()], matrix: Matrix = [f(), f(), f(), f(), f(), f()];
        rectBounds(rect, matrix);
        commands.push(r ? { op: 'rect', ...r, rect, matrix } : { op: 'clear', rect, matrix }); break;
      }
      case Op.Fill: case Op.Clip: {
        const r = op === Op.Fill ? resource(true) : null;
        const rule = decodeRule(u()), segments = readPath();
        commands.push(r ? { op: 'fill', ...r, rule, segments } : { op: 'clip', rule, segments }); break;
      }
      case Op.Save: if (++depth > AGDL.maxDepth) fail('save depth'); commands.push({ op: 'save' }); break;
      case Op.Restore: if (--depth < 0) fail('restore underflow'); commands.push({ op: 'restore' }); break;
      default: fail('unknown opcode');
    }
    if (cursor !== limit) fail('unexpected record payload');
  }
  if (cursor !== end || depth !== 0) fail('trailing data or unbalanced state');
  return { generation, width, height, commands };
}
