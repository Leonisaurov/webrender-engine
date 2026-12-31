import assert from 'node:assert/strict';import {build} from 'esbuild';
const bundle=await build({stdin:{contents:"export {traceSvgPathData} from './src/engine/svg/svgrender.ts';",resolveDir:process.cwd()},bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent'});
const {traceSvgPathData}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const trace=d=>{const rows=[];const ctx=new Proxy({}, {get(_obj,key){return (...args)=>rows.push([key,...args]);}});assert.ok(traceSvgPathData(ctx,d));return rows;};
const approx=(actual,expected,label)=>{assert.equal(actual.length,expected.length,label);for(let i=0;i<actual.length;i++)assert.ok(Math.abs(actual[i]-expected[i])<1e-8,`${label}: ${actual} expected ${expected}`);};
let cases=0;
for(const large of [0,1])for(const sweep of [0,1]){
  const rows=trace(`M10 0 A10 10 0 ${large} ${sweep} 0 10`);
  const center=rows.find(x=>x[0]==='translate'),arc=rows.find(x=>x[0]==='arc');
  approx(center.slice(1),large===sweep?[10,10]:[0,0],'signed arc center flags '+large+sweep);
  approx([arc[5]-arc[4]],[Math.PI/2*(large?3:1)*(sweep?1:-1)],'arc sweep flags '+large+sweep);cases++;
}
const phi=Math.PI/6,cx=100,cy=50,rx=12,ry=6;
const from=[cx+rx*Math.cos(phi),cy+rx*Math.sin(phi)],to=[cx-ry*Math.sin(phi),cy+ry*Math.cos(phi)];
for(const large of [0,1])for(const sweep of [0,1]){
  const rows=trace(`M${from.join(' ')} A12 6 30 ${large} ${sweep} ${to.join(' ')}`);
  const center=rows.find(x=>x[0]==='translate'),scale=rows.find(x=>x[0]==='scale'),rotate=rows.find(x=>x[0]==='rotate');
  approx(center.slice(1),large===sweep?[from[0]+to[0]-cx,from[1]+to[1]-cy]:[cx,cy],'rotated signed arc center '+large+sweep);
  approx(scale.slice(1),[1,.5],'rotated ellipse scale');approx(rotate.slice(1),[phi],'ellipse rotation');cases++;
}
for(const large of [0,1])for(const sweep of [0,1]){
  const rows=trace(`M0 0 A10 5 0 ${large} ${sweep} 40 0`);
  approx(rows.find(x=>x[0]==='translate').slice(1),[20,0],'normalized radii midpoint');
  approx([rows.find(x=>x[0]==='arc')[3]],[20],'normalized rx');
  approx(rows.find(x=>x[0]==='scale').slice(1),[1,.5],'normalized ry/rx');cases++;
}
for(const d of ['M2 3 A0 8 0 0 1 15 17','M2 3 A9 8 0 1 1 2 3']){
  const rows=trace(d);assert.ok(!rows.some(x=>x[0]==='arc'||x[0]==='translate'),'degenerate arc emitted nondegenerate geometry');assert.ok(rows.some(x=>x[0]==='lineTo'));cases++;
}
console.log('AURORA_SVG_SIGNED_ARC_CENTERS_PASS',cases);
