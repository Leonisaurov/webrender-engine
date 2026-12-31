/** Shared bounded Lua/translator Canvas 2D capability profile.
 * Scalar translator profile: no dynamic host access, object/Path2D, WebGL or WebGPU.
 */
export const CANVAS_METHODS: Readonly<Record<string, { min: number; max: number }>> = Object.freeze({
  fillRect:{min:4,max:4}, clearRect:{min:4,max:4}, strokeRect:{min:4,max:4},
  beginPath:{min:0,max:0}, closePath:{min:0,max:0}, moveTo:{min:2,max:2}, lineTo:{min:2,max:2},
  rect:{min:4,max:4}, arc:{min:5,max:6}, ellipse:{min:7,max:8}, arcTo:{min:5,max:5},
  quadraticCurveTo:{min:4,max:4}, bezierCurveTo:{min:6,max:6},
  fill:{min:0,max:1}, stroke:{min:0,max:0}, clip:{min:0,max:1},
  fillText:{min:3,max:4}, strokeText:{min:3,max:4},
  save:{min:0,max:0}, restore:{min:0,max:0}, translate:{min:2,max:2},
  scale:{min:2,max:2}, rotate:{min:1,max:1}, transform:{min:6,max:6},
  setTransform:{min:6,max:6}, resetTransform:{min:0,max:0},
});
export const CANVAS_PROPS: Readonly<Record<string,'string'|'number'|'boolean'>> = Object.freeze({
  fillStyle:'string', strokeStyle:'string', font:'string', textAlign:'string', textBaseline:'string',
  direction:'string', lineWidth:'number', lineCap:'string', lineJoin:'string', miterLimit:'number',
  lineDashOffset:'number', globalAlpha:'number', globalCompositeOperation:'string',
  imageSmoothingEnabled:'boolean', imageSmoothingQuality:'string', shadowBlur:'number',
  shadowColor:'string', shadowOffsetX:'number', shadowOffsetY:'number',
});

// Explicit native typed-object subset. Kept separate from the scalar translator
// profile so existing conversion adapters cannot accidentally accept objects.
export const LUA_CANVAS_MAX_IMAGE_PIXELS=16_384;
export const LUA_CANVAS_MAX_IMAGE_BYTES=2_097_152; // cumulative allocation per document
export const LUA_CANVAS_MAX_PIXEL_SEQUENCE=4_096; // one dense Lua transfer
