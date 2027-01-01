import assert from 'node:assert/strict';
import { CanvasRecorder } from '../android/engine/canvas-recorder.ts';
const baseline=process.argv.includes('--baseline');
const make=(call)=>{const r=new CanvasRecorder(296,493);call(r.context);const before=r.getPathSegments();r.context.clip();const after=JSON.parse(r.toJSON()).find(x=>x.op==='clip').segments;return{before,after};};
const outOfRange=p=>p.some(seg=>seg.slice(1).some(n=>Math.abs(n)>1_000_000));
const polygon=p=>p.filter(s=>s[0]!=='Z').map(s=>s.slice(1));
function inside(p,x,y){let hit=false;for(let i=0,j=p.length-1;i<p.length;j=i++){let [xi,yi]=p[i],[xj,yj]=p[j];if((yi>y)!==(yj>y)&&x<(xj-xi)*(y-yi)/(yj-yi)+xi)hit=!hit;}return hit;}
const cases=[
 ['translated x-axis sentinel',ctx=>{ctx.translate(7,9);ctx.beginPath();ctx.rect(20,-1e6,60,2e6);}],
 ['translated y-axis sentinel',ctx=>{ctx.translate(11,8);ctx.beginPath();ctx.rect(-1e6,130,2e6,45);}],
 ['rotated strip',ctx=>{ctx.translate(160,225);ctx.rotate(.43);ctx.beginPath();ctx.rect(-1e6,-30,2e6,60);}],
 ['reversed winding',ctx=>{ctx.translate(5,-17);ctx.beginPath();ctx.rect(100,1e6,-55,-2e6);}],
 ['entirely outside',ctx=>{ctx.beginPath();ctx.rect(1e6+10,20,100,60);}],
 ['degenerate zero area',ctx=>{ctx.translate(0,5);ctx.beginPath();ctx.rect(40,-1e6,0,2e6);}],
];
let samples=0;
for(let [name,call] of cases){const {before,after}=make(call);assert.ok(outOfRange(before),name);if(baseline){assert.deepEqual(after,before);continue;}
 assert.ok(!outOfRange(after),name);assert.ok(after.length<=9,name);
 for(let y=.25;y<493;y+=3.13)for(let x=.37;x<296;x+=4.39){assert.equal(inside(polygon(before),x,y),inside(polygon(after),x,y),name+' '+x+','+y);samples++;}
}
const ordinary=make(ctx=>{ctx.beginPath();ctx.rect(20,30,40,50);});assert.deepEqual(ordinary.before,ordinary.after);
const curve=make(ctx=>{ctx.beginPath();ctx.moveTo(10,20);ctx.bezierCurveTo(2e6,10,20,50,30,40);ctx.closePath();});assert.deepEqual(curve.before,curve.after);assert.ok(outOfRange(curve.after));
const bow=make(ctx=>{ctx.beginPath();ctx.moveTo(-2e6,0);ctx.lineTo(20,100);ctx.lineTo(-2e6,100);ctx.lineTo(20,0);ctx.closePath();});assert.deepEqual(bow.before,bow.after);assert.ok(outOfRange(bow.after));
console.log('ANDROID_CLIP_BOUNDARY_RECORDER_'+(baseline?'BASELINE':'FIXED')+'_OK',JSON.stringify({cases:cases.length,samples,ordinaryUnchanged:true,unsupportedCurvedAndBowtieStillRejected:true}));
