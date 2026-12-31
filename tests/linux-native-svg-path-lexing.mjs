import assert from 'node:assert/strict';
import { build } from 'esbuild';
const bundle=await build({stdin:{contents:"export { traceSvgPathData } from './src/engine/svg/svgrender.ts'; export { svgPathBounds } from './src/engine/svg/path-bounds.ts';",resolveDir:process.cwd()},bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent'});
const { traceSvgPathData,svgPathBounds }=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const trace=d=>{
  const rows=[];const ctx=new Proxy({}, {get(_obj,name){return (...args)=>rows.push([name,...args]);}});
  traceSvgPathData(ctx,d);return rows;
};
const cases=[
 ['M1.5.6l2.3.4 5.6-.7h+1.2v-2E-1c.5.6 1.2-.4 2.3.4s.5.6 1.2-.4q.5.6 1.2-.4t.8.9zm+2.5.5a2.5 3.5 0 012.5.5 2.5 3.5 0 10-2.5-.5z',
  'M 1.5 .6 l 2.3 .4 5.6 -.7 h +1.2 v -2E-1 c .5 .6 1.2 -.4 2.3 .4 s .5 .6 1.2 -.4 q .5 .6 1.2 -.4 t .8 .9 z m +2.5 .5 a 2.5 3.5 0 0 1 2.5 .5 2.5 3.5 0 1 0 -2.5 -.5 z'],
 ['M1e1 2E1L+3.5e1-4.2E0 1..5z','M 10 20 L 35 -4.2 1 .5 z'],
 ['M5.5.5L25.5.5 25.5 20.5 5.5 20.5Z m28.5.5a8 8 0 0116 0 8 8 0 01-16 0z',
  'M 5.5 .5 L 25.5 .5 25.5 20.5 5.5 20.5 Z m 28.5 .5 a 8 8 0 0 1 16 0 8 8 0 0 1 -16 0 z'],
 ['M1 2 L3 4 5','M 1 2 L 3 4'],
 ['M1 2 A4 5 0 20 8 9','M 1 2'],
 ['M1 2 L3 4 @','M 1 2 L 3 4'],
];
for(const [compact,spaced] of cases){
 const a=trace(compact),b=trace(spaced);
 assert.deepEqual(a,b,'compact SVG path must match explicit-spaced geometry: '+compact);
 assert.ok(a.length>=2);assert.deepEqual(svgPathBounds(compact),svgPathBounds(spaced),'compact SVG path bounds must match spaced path');
}
assert.deepEqual(trace('M1.5.6'),[['beginPath'],['moveTo',1.5,.6]]);
console.log('AURORA_SVG_COMPACT_PATH_TRACE_PASS',cases.length+1);
