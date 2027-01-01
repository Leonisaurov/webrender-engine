import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';import {PNG} from 'pngjs';
const [prior,candidate,out]=process.argv.slice(2);fs.mkdirSync(out,{recursive:true});
const rect=(x,y,width,height,color,alpha=1,extra={})=>({op:'rect',x,y,width,height,color,alpha,...extra});
const clear=(w,h)=>({op:'clear',x:0,y:0,width:w,height:h});
const clip=(x,y,w,h)=>({op:'clip',segments:[['M',x,y],['L',x+w,y],['L',x+w,y+h],['L',x,y+h],['Z']]});
const save={op:'save'},restore={op:'restore'};
const image=(cw,ch,commands,sx=0,sy=0,sw=cw,sh=ch,x=0,y=0,width=sw,height=sh,extra={})=>({op:'image',x,y,width,height,sourceX:sx,sourceY:sy,sourceWidth:sw,sourceHeight:sh,canvasWidth:cw,canvasHeight:ch,commands,alpha:1,imageSmoothingEnabled:true,imageSmoothingQuality:'low',transform:[1,0,0,1,0,0],...extra});
const W=1100,H=700;
const p=[clear(W,H),rect(0,0,W,H,'#fafaf9'),save,rect(0,0,400,88,'#ed5266',.8),save,clip(20,5,1000,130),
rect(50,0,800,89,'#2367de',.8),rect(820,0,280,89,'#42efaa'),rect(0,88,1100,1,'#f4c673'),rect(80,20,90,40,'#333333',.6,{transform:[1,0,0,1,25,8]}),
image(64,64,[rect(0,0,64,64,'#f82a11'),rect(0,0,30,30,'#22ffaa',.7)],0,0,64,64,70,8,64,64)];
const backdrop=(source,sourceH=H)=>image(138,11,[clear(138,11),image(138,11,[clear(138,11),image(W,sourceH,source,0,0,W,88,0,0,138,11)],0,0,138,11,0,0,138,11,{canvasFilter:'blur(1px)'})],0,0,138,11,0,0,W,88);
const frame=(prefix=p,source=[...prefix,restore,restore],between=[save,clip(0,0,W,88)],sourceH=H)=>[...prefix,...between,backdrop(source,sourceH),restore,restore,restore];
const results=[];
function run(bin,name,commands){
 let input=path.join(out,name+'.json'),png=path.join(out,name+'.png');fs.writeFileSync(input,JSON.stringify(commands));
 const r=spawnSync(bin,[input,png,String(W),String(H)],{encoding:'utf8',timeout:45000,env:{...process.env,AURORA_NATIVE_REPLAY_DIAGNOSTICS:'1'}});
 assert(!r.error,String(r.error));const m=r.stderr.match(/NATIVE_PREFIX_PROOF ([^\r\n]+)/),stats=m?Object.fromEntries([...m[1].matchAll(/(\w+)=(\d+)/g)].map(([_,k,v])=>[k,+v])):null;
 const line=r.stdout.split(/\r?\n/).find(x=>x.startsWith('NATIVE_REPLAY_METRICS '));
 let row={name,status:r.status,stats,metrics:line?JSON.parse(line.slice('NATIVE_REPLAY_METRICS '.length)):null,stderr:r.stderr.slice(-1100)};
 results.push(row);console.log('NATIVE_PREFIX_TEST',JSON.stringify(row));return {...row,png};
}
function compare(name,commands,hits,valid=true){
 const a=run(prior,name+'-prior',commands),b=run(candidate,name+'-candidate',commands);
 assert.equal(a.status,valid?0:1,a.stderr);assert.equal(b.status,valid?0:1,b.stderr);assert.equal(b.stats?.hits,hits,name+' prefix admission');
 if(valid){assert(PNG.sync.read(fs.readFileSync(a.png)).data.equals(PNG.sync.read(fs.readFileSync(b.png)).data),name+' full replay pixel equivalence');}
 else assert(!fs.existsSync(b.png));
 return b;
}
let exact=compare('actual-shape-exact-prefix',frame(),1);assert(exact.stats.logical>p.length);assert.equal(exact.stats.avoidedSourcePixels,W*(H-89));
let modified=[...p];modified[3]={...modified[3],color:'#2266aa'};compare('mismatched-prefix-fallback',frame(p,[...modified,restore,restore]),0);
compare('intervening-pixel-mutation-fallback',frame(p,[...p,restore,restore],[rect(0,0,20,20,'#ffdd99'),save,clip(0,0,W,88)]),0);
compare('source-canvas-size-fallback',frame(p,[...p,restore,restore],[save,clip(0,0,W,88)],H+1),0);
compare('non-synthetic-tail-fallback',frame(p,[...p,{op:'restore',extra:true},restore]),0);
const noClear=p.slice(1);compare('no-root-clear-fallback',frame(noClear,[...noClear,restore,restore]),0);
compare('malformed-underflow-stays-refused',frame(p,[...p,restore,restore,restore]),0,false);
let deep=[rect(0,0,8,8,'#fff')];for(let i=0;i<4;i++)deep=[image(8,8,deep)];
let deepPrefix=[...p,...deep];compare('deeper-consumer-cap-stays-refused',frame(deepPrefix),0,false);
let hugePrefix=[...p,...Array.from({length:5000},(_,i)=>i%2?restore:save)];compare('logical-duplicate-cap-stays-refused',frame(hugePrefix),0,false);
fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(results,null,2)+'\n');console.log('NATIVE_EXACT_PREFIX_PROOF_PASS');
