import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';import {PNG} from 'pngjs';
const [prior,candidate,out]=process.argv.slice(2);fs.mkdirSync(out,{recursive:true});
const rect=(x,y,width,height,color,alpha=1)=>({op:'rect',x,y,width,height,color,alpha});
const image=(w,h,commands,x=0,y=0,width=w,height=h,extra={})=>({op:'image',x,y,width,height,sourceX:0,sourceY:0,sourceWidth:w,sourceHeight:h,canvasWidth:w,canvasHeight:h,commands,alpha:1,imageSmoothingEnabled:false,transform:[1,0,0,1,0,0],...extra});
const paint=(w,h,c)=>[rect(0,0,w,h,c)];
const results=[];
function run(bin,label,commands,w=128,h=128){
 const inFile=path.join(out,label+'.json'),png=path.join(out,label+'.png');fs.writeFileSync(inFile,JSON.stringify(commands));
 const r=spawnSync(bin,[inFile,png,String(w),String(h)],{encoding:'utf8',timeout:45000,env:{...process.env,AURORA_NATIVE_REPLAY_DIAGNOSTICS:'1'}});
 assert(!r.error,String(r.error));const m=r.stderr.match(/NATIVE_REPLAY_MEMO ([^\r\n]+)/);const stats=m?Object.fromEntries([...m[1].matchAll(/(\w+)=(\d+)/g)].map(([_,k,v])=>[k,+v])):null;
 const metricsLine=r.stdout.split(/\r?\n/).find(x=>x.startsWith('NATIVE_REPLAY_METRICS '));
 const row={label,status:r.status,stats,metrics:metricsLine?JSON.parse(metricsLine.slice('NATIVE_REPLAY_METRICS '.length)):null,stderr:r.stderr.slice(-1500)};
 results.push(row);console.log('NATIVE_MEMO_TEST',JSON.stringify(row));return {...row,png};
}
const px=(p,x,y)=>[...PNG.sync.read(fs.readFileSync(p)).data.subarray((y*128+x)*4,(y*128+x)*4+4)];
function agree(label,commands){
 let a=run(prior,label+'-prior',commands),b=run(candidate,label+'-candidate',commands);assert.equal(a.status,0,a.stderr);assert.equal(b.status,0,b.stderr);assert(PNG.sync.read(fs.readFileSync(a.png)).data.equals(PNG.sync.read(fs.readFileSync(b.png)).data),label+' screenshot drift');assert(b.stats&&b.stats.hits>0);assert(b.stats.peakRetainedPixels<=4194304);return b;
}
const red=paint(32,32,'#ff0000'),blue=paint(32,32,'#0000ff');
const placements=[image(32,32,red,0,0),image(32,32,blue,32,0),image(32,32,red,64,0,32,32,{alpha:.5}),image(32,32,blue,0,32,64,64,{sourceX:8,sourceWidth:24})];
let a=agree('content-and-source-crop',placements);assert.deepEqual(px(a.png,8,8),[255,0,0,255]);assert.deepEqual(px(a.png,40,8),[0,0,255,255]);assert.equal(a.stats.hits,2);
const large=paint(640,1164,'#07bfa2'),repeat=Array.from({length:24},()=>image(640,1164,large,0,0,128,128));
let old=run(prior,'repeat-prior',repeat),next=run(candidate,'repeat-candidate',repeat);assert.equal(old.status,1);assert.equal(next.status,0,next.stderr);assert.equal(next.stats.hits,23);assert.equal(next.stats.logicalCharged,23);assert.deepEqual(px(next.png,10,10),[7,191,162,255]);
const variants=Array.from({length:6},(_,i)=>image(896,896,paint(896,896,'#'+(0xa12110+i).toString(16)),0,0,128,128));let ev=agree('cache-eviction',[...variants,...variants.slice().reverse()]);assert(ev.stats.evictions>0);
const expensive=image(896,896,[image(640,640,paint(640,640,'#f13220'),0,0,896,896),image(640,640,paint(640,640,'#2468ab'),0,0,896,896),image(640,640,paint(640,640,'#32dd7e'),0,0,896,896)],0,0,128,128);
const priority=agree('parent-priority',[expensive,...variants,expensive,...variants.slice().reverse()]);assert(priority.stats.logicalCharged>=6,'expensive nested parent should survive cheap cache pressure');
const leaf=image(640,640,paint(640,640,'#3388aa'),0,0,896,896);
const domParent=image(896,896,[leaf],0,0,128,128);
let dom=agree('dominated-child',[domParent,domParent]);assert(dom.stats.dominated>=1);assert.equal(dom.stats.hits,1);assert.equal(dom.stats.logicalCharged,2);
let independent=agree('independent-child',[domParent,domParent,leaf]);assert.equal(independent.stats.dominated,0);assert.equal(independent.stats.hits,2);assert.equal(independent.stats.logicalCharged,3);
const many=Array.from({length:17},(_,i)=>image(1024,1024,paint(1024,1024,'#'+(0xbba100+i).toString(16)),0,0,128,128));
const overcommands=Array.from({length:11},()=>image(4,4,Array.from({length:1000},(_,i)=>({op:i%2?'restore':'save'})),0,0,4,4));
const underflow=[image(8,8,[{op:'restore'}]),image(8,8,[{op:'restore'}])];
let nested=[rect(0,0,4,4,'#fff')];for(let i=0;i<7;i++)nested=[image(4,4,nested)];
for(const [name,commands] of [['distinct-work-cap',many],['logical-command-cap',overcommands],['underflow',underflow],['depth-cap',nested]]){
 let a=run(prior,name+'-prior',commands),b=run(candidate,name+'-candidate',commands);assert.equal(a.status,1,a.stderr);assert.equal(b.status,1,b.stderr);assert(!fs.existsSync(b.png));
}
fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(results,null,2)+'\n');console.log('NATIVE_MEMO_CONTROLLED_PASS');
