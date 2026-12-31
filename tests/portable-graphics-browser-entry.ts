import { replayPortableCanvas2D } from '../src/engine/graphics/portable-canvas2d.ts';
import { drawScene, makeFixture, width, height, generation } from './portable-graphics-fixture.mjs';

(globalThis as any).__runPortableGraphics = () => {
  function context() {
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    return canvas.getContext('2d', {willReadFrequently: true})!;
  }
  const reference = context(), candidate = context();
  const f = makeFixture();
  drawScene(reference);
  replayPortableCanvas2D(candidate, f.bytes, generation);
  const expected = reference.getImageData(0, 0, width, height).data;
  const actual = candidate.getImageData(0, 0, width, height).data;
  let changed = 0;
  for (let i=0;i<actual.length;i+=4) {
    if (actual.subarray(i,i+4).some((v,j)=>v!==expected[i+j])) changed++;
  }
  const probes = [[0,0],[13,9],[17,13],[21,17],[49,20],[55,39]]
    .map(([x,y])=>Array.from(candidate.getImageData(x,y,1,1).data));
  let rejected = 0;
  const corrupted = f.bytes.slice();
  new DataView(corrupted.buffer).setUint32(32,99,true);
  for(const [bytes,g] of [[corrupted,generation],[f.bytes,generation+1]] as const) {
    try { replayPortableCanvas2D(candidate,bytes,g); } catch(error) { if(error instanceof RangeError) rejected++; else throw error; }
  }
  const after = candidate.getImageData(0,0,width,height).data;
  const unchanged = after.every((v,i)=>v===actual[i]);
  candidate.canvas.width = width+1;
  try { replayPortableCanvas2D(candidate,f.bytes,generation); } catch(error) { if(error instanceof RangeError) rejected++; else throw error; }
  const referenceSamples:number[] = [], pilotSamples:number[] = [];
  // Controlled raster-call comparison only, excludes real page layout, transport and display presentation.
  const a = context(),b = context();
  for(let i=-8;i<64;i++) for(let arm=0;arm<2;arm++) {
    const pilot = ((i&1)===0)===(arm===0), ctx=pilot?b:a;
    const start=performance.now();
    for(let j=0;j<16;j++) {
      if(pilot)replayPortableCanvas2D(ctx,f.bytes,generation);
      else drawScene(ctx);
    }
    const duration=(performance.now()-start)/16;
    if(i>=0)(pilot?pilotSamples:referenceSamples).push(duration);
  }
  return {changed,pixels:width*height,probes,rejected,unchanged,
    hex:Array.from(f.bytes,byte=>byte.toString(16).padStart(2,'0')).join(''),
    legacyBytes:new TextEncoder().encode(f.json).length,binaryBytes:f.bytes.length,
    referenceSamples,pilotSamples,backend:'host Chromium Canvas2D, DPR 1, bitmap readback only'};
};
