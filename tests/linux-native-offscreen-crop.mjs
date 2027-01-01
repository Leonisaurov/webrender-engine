import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';import {PNG} from 'pngjs';
const [prior,candidate,out]=process.argv.slice(2);fs.mkdirSync(out,{recursive:true});
const rect=(x,y,width,height,color,alpha=1,extra={})=>({op:'rect',x,y,width,height,color,alpha,...extra});
const image=(cw,ch,commands,sx=0,sy=0,sw=cw,sh=ch,x=0,y=0,width=sw,height=sh,extra={})=>({op:'image',x,y,width,height,sourceX:sx,sourceY:sy,sourceWidth:sw,sourceHeight:sh,canvasWidth:cw,canvasHeight:ch,commands,alpha:1,imageSmoothingEnabled:true,imageSmoothingQuality:'low',transform:[1,0,0,1,0,0],...extra});
const clip=(x,y,w,h)=>({op:'clip',segments:[['M',x,y],['L',x+w,y],['L',x+w,y+h],['L',x,y+h],['Z']]});
const clear=(w,h)=>({op:'clear',x:0,y:0,width:w,height:h});
const results=[];
function run(bin,name,commands,w,h){
 const input=path.join(out,name+'.json'),png=path.join(out,name+'.png');fs.writeFileSync(input,JSON.stringify(commands));
 const r=spawnSync(bin,[input,png,String(w),String(h)],{encoding:'utf8',timeout:45000,env:{...process.env,AURORA_NATIVE_REPLAY_DIAGNOSTICS:'1'}});
 assert(!r.error,String(r.error));const m=r.stderr.match(/NATIVE_REPLAY_MEMO ([^\r\n]+)/);
 const stats=m?Object.fromEntries([...m[1].matchAll(/(\w+)=(\d+)/g)].map(([_,k,v])=>[k,+v])):null;
 const line=r.stdout.split(/\r?\n/).find(x=>x.startsWith('NATIVE_REPLAY_METRICS '));
 const row={name,status:r.status,stats,metrics:line?JSON.parse(line.slice('NATIVE_REPLAY_METRICS '.length)):null,stderr:r.stderr.slice(-1200)};
 results.push(row);console.log('NATIVE_CROP_TEST',JSON.stringify(row));return {...row,png};
}
function agree(name,commands,w,h,expectedCrop){
 let a=run(prior,name+'-prior',commands,w,h),b=run(candidate,name+'-candidate',commands,w,h);
 assert.equal(a.status,0,a.stderr);assert.equal(b.status,0,b.stderr);
 const ap=PNG.sync.read(fs.readFileSync(a.png)),bp=PNG.sync.read(fs.readFileSync(b.png));
 assert(ap.data.equals(bp.data),name+' exact full-surface-vs-crop pixel mismatch');
 assert.equal(b.stats.cropCount>0,expectedCrop,name+' admitted crop');return b;
}
const scene=[clear(1100,700),rect(0,0,1100,700,'#fafaf9'),rect(0,0,50,88,'#e34567'),rect(50,0,800,89,'#2367de'),rect(820,0,280,89,'#42efaa'),rect(0,88,1100,1,'#f4c673'),rect(80,20,90,40,'#333333',.6,{transform:[1,0,0,1,25,8]})];
agree('production-shape-bilinear',[image(1100,700,scene,0,0,1100,88,0,0,138,11)],138,11,true);
agree('production-shape-nearest',[image(1100,700,scene,0,0,1100,88,0,0,138,11,{imageSmoothingEnabled:false})],138,11,true);
const offset=[clear(640,640),rect(80,150,220,180,'#542299',.8),rect(110,234,130,90,'#22aacc'),rect(111,235,128,88,'#ff4466',.5),
{op:'save'},clip(125,240,100,80),rect(0,0,150,100,'#55dd99',.7,{transform:[1,0,0,1,110,220]}),{op:'restore'},
rect(239,235,1,88,'#fff000'),rect(111,323,128,1,'#0077aa')];
agree('offset-transparent-halo',[image(640,640,offset,111,235,128,88,15,8,158,91,{alpha:.73})],200,120,true);
const mask=[clear(640,640),rect(100,100,300,300,'#df8822'),image(640,640,[rect(115,160,70,90,'#fff'),rect(185,160,70,90,'#fff',.5)],0,0,640,640,0,0,640,640,{compositeOperation:'destination-in'})];
agree('nested-destination-in',[image(640,640,mask,100,150,128,88,0,0,131,90)],131,90,true);
const blur=[rect(0,0,640,640,'#183046'),image(300,300,[rect(0,0,140,140,'#fa47c2',.7),rect(100,80,150,180,'#39e8af',.6)],0,0,300,300,170,180,300,300,{canvasFilter:'blur(60px)',alpha:.8})];
agree('nested-blur-and-translated-crop',[image(640,640,blur,150,240,128,88,0,0,133,91)],133,91,true);
agree('fractional-source-unchanged',[image(640,640,offset,111.25,235,128,88,0,0,133,91)],133,91,false);
agree('out-of-canvas-unchanged',[image(640,640,offset,600,620,128,88,0,0,133,91)],133,91,false);
agree('large-crop-unchanged',[image(640,640,offset,10,10,400,400,0,0,133,91)],133,91,false);
const make=(c)=>[rect(0,0,1100,700,c)];
const many=Array.from({length:22},(_,i)=>image(1100,700,make('#'+(0x214040+i).toString(16)),0,0,1100,88,0,0,138,11));
let fail=run(prior,'distinct-large-crops-prior',many,138,11),pass=run(candidate,'distinct-large-crops-candidate',many,138,11);
assert.equal(fail.status,1);assert.equal(pass.status,0,pass.stderr);assert.equal(pass.stats.cropCount,22);
assert.equal(pass.stats.cropSavedPixels,22*(1100*700-1100*89));const bp=PNG.sync.read(fs.readFileSync(pass.png));assert.deepEqual([...bp.data.subarray((5*138+60)*4,(5*138+60)*4+4)],[33,64,85,255]);
for(const [name,child] of [['unsupported-outside',[rect(0,0,640,640,'#fff'),{op:'unknown',x:500,y:500}]],['restore-underflow',[{op:'restore'}]],['filter-outside',[image(300,300,[],0,0,300,300,400,400,300,300,{canvasFilter:'brightness(2)'})]]]){
 const commands=[image(640,640,child,0,0,128,88,0,0,133,91)];let a=run(prior,name+'-prior',commands,133,91),b=run(candidate,name+'-candidate',commands,133,91);
 assert.equal(a.status,1,a.stderr);assert.equal(b.status,1,b.stderr);assert(!fs.existsSync(b.png));
}
fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(results,null,2)+'\n');console.log('NATIVE_INTEGER_CROP_EXACT_PASS');
