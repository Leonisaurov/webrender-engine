import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {spawn} from 'node:child_process';
import {PNG} from 'pngjs';import pw from './cdp.mjs';
const [old,candidate,out,prior,forced]=process.argv.slice(2);fs.mkdirSync(out,{recursive:true});
const rect=(x,y,width,height,color,alpha=1)=>({op:'rect',x,y,width,height,color,alpha});
const img=(x,y,w,h,sigma,commands,alpha=1,transform=[1,0,0,1,0,0])=>({op:'image',x,y,width:w,height:h,sourceX:0,sourceY:0,sourceWidth:w,sourceHeight:h,canvasWidth:w,canvasHeight:h,commands,alpha,imageSmoothingEnabled:true,imageSmoothingQuality:'low',transform,canvasFilter:`blur(${sigma}px)`});
const clip=(x,y,w,h)=>({op:'clip',segments:[['M',x,y],['L',x+w,y],['L',x+w,y+h],['L',x,y+h],['Z']]});
const scenes=[
  {name:'zero',width:180,height:120,commands:[rect(0,0,180,120,'#19334d'),img(25,30,80,50,0,[rect(0,0,40,50,'#cc4433'),rect(40,0,40,50,'#22bb88')])]},
  {name:'one',width:170,height:140,commands:[rect(0,0,170,140,'#19334d'),{op:'save'},clip(20,12,115,110),img(30,22,64,64,1,[rect(0,0,34,34,'#ff3300'),rect(24,25,40,39,'#0077ee',.5)],.65),{op:'restore'}]},
  {name:'transparent-spill',width:100,height:100,commands:[img(38,40,15,15,4,[rect(0,0,15,15,'#e14a22')])]},
  {name:'large',width:960,height:700,commands:[rect(0,0,960,700,'#14213d'),img(40,35,583,583,60,[rect(0,0,290,280,'#ff00ff',.7),rect(180,155,250,300,'#00ffbb',.8)],.55)]},
  {name:'nested',width:320,height:170,commands:[rect(0,0,320,170,'#14213d'),img(70,70,120,11,1,[img(0,-18,120,58,60,[rect(0,0,100,58,'#ff5500')]),rect(90,3,12,5,'#00ffbb')])]},
  {name:'desktop-1100',width:1100,height:700,newTiled:true,commands:[rect(0,0,1100,700,'#14213d'),img(0,0,1100,700,60,[rect(0,0,475,462,'#ff00ff',.7),rect(420,155,530,410,'#00ffbb',.8),rect(655,0,445,180,'#ff6600',.6)],.55)]},
  {name:'clipped-large-source',width:128,height:128,newTiled:true,commands:[rect(0,0,128,128,'#14213d'),{op:'save'},clip(15,12,98,106),img(0,0,1024,1024,60,[rect(0,0,200,200,'#22aaff',.8)],.6),{op:'restore'}]},
  {name:'translated',width:160,height:130,commands:[rect(0,0,160,130,'#14213d'),img(10,12,60,60,8,[rect(0,0,60,60,'#2255ff')],1,[1,0,0,1,12,7])]},
];
const failures=[
 ['chain',{...img(0,0,80,40,1,[rect(0,0,80,40,'#ff0000')]),canvasFilter:'blur(1px) brightness(2)'}],
 ['url-filter',{...img(0,0,80,40,1,[]),canvasFilter:'url(#filter)'}],
 ['negative-sigma',{...img(0,0,80,40,1,[]),canvasFilter:'blur(-1px)'}],
 ['excessive-sigma',img(0,0,80,40,61,[])],
 ['unknown-filter',{...img(0,0,80,40,1,[]),canvasFilter:'opacity(0.5)'}],
 ['scale',{...img(0,0,80,40,1,[]),transform:[2,0,0,2,0,0]}],
 ['crop',{...img(0,0,80,40,1,[]),sourceX:1,sourceWidth:79}],
 ['resize',{...img(0,0,80,40,1,[]),width:81}],
 ['fractional-geometry',img(1.5,0,80,40,1,[])],
 ['invalid-number',{...img(0,0,80,40,1,[]),sourceX:'0'}],
 ['external',{...img(0,0,80,40,1,[]),imageId:'forbidden'}],
 ['non-image',{...rect(0,0,80,40,'#fff'),canvasFilter:'blur(1px)'}],
 ['shadow',{...img(0,0,80,40,1,[]),shadowBlur:4}],
 ['composite',{...img(0,0,80,40,1,[]),compositeOperation:'destination-out'}],
 ['aggregate-surface-cap',Array.from({length:17},(_,i)=>img(0,0,1024,1024,60,[rect(0,0,1024,1024,'#ffffff'),rect(i,0,1,1,'#ff0000')]))],
];
const invoke=async(bin,fixture,png,w,h)=>{
 let stdout='',stderr='',peakPssKiB=0,samples=0;
 const p=spawn(bin,[fixture,png,String(w),String(h)],{encoding:'utf8'});
 p.stdout.on('data',v=>stdout+=String(v));p.stderr.on('data',v=>stderr+=String(v));
 const sample=()=>{try{const line=fs.readFileSync('/proc/'+p.pid+'/smaps_rollup','utf8').match(/^Pss:\s+(\d+) kB$/m);if(line){peakPssKiB=Math.max(peakPssKiB,Number(line[1]));samples++;}}catch{}};
 const timer=setInterval(sample,5),killer=setTimeout(()=>p.kill('SIGKILL'),25000);
 const result=await new Promise((resolve,reject)=>{p.on('error',reject);p.on('close',(status,signal)=>resolve({status,signal}));});
 clearInterval(timer);clearTimeout(killer);sample();
 const metricsLine=stdout.split(/\r?\n/).find(s=>s.startsWith('NATIVE_REPLAY_METRICS '));
 return {...result,stdout,stderr,peakPssKiB,samples,metrics:metricsLine?JSON.parse(metricsLine.slice('NATIVE_REPLAY_METRICS '.length)):null};
};
const report={scenes:[],refusals:[]};const browser=await pw.chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:1024,height:768}});await page.goto('about:blank');
 for(const scene of scenes){
  const fixture=path.join(out,scene.name+'.json');fs.writeFileSync(fixture,JSON.stringify(scene.commands));
  const original=await invoke(old,fixture,path.join(out,scene.name+'-old.png'),scene.width,scene.height);
  assert.equal(original.status,1,'baseline must refuse canvasFilter');assert.match(original.stderr,/filter=1/);
  assert(!fs.existsSync(path.join(out,scene.name+'-old.png')));
  const native=await invoke(candidate,fixture,path.join(out,scene.name+'-native.png'),scene.width,scene.height);
  assert.equal(native.status,0,JSON.stringify(native));assert.match(native.stdout,/GTK_DRAW_CALLBACK_OK/);
  let priorResult=null,forcedResult=null;
  if(prior){
    const priorPng=path.join(out,scene.name+'-prior.png');priorResult=await invoke(prior,fixture,priorPng,scene.width,scene.height);
    if(scene.newTiled){assert.equal(priorResult.status,1,'prior single padded cap should refuse '+scene.name);assert.match(priorResult.stderr,/Native blur padded surface budget/);}
    else {assert.equal(priorResult.status,0,priorResult.stderr);const a=PNG.sync.read(fs.readFileSync(priorPng)),b=PNG.sync.read(fs.readFileSync(path.join(out,scene.name+'-native.png')));assert(a.data.equals(b.data),'new visible-tile pixels drift from prior '+scene.name);}
  }
  if(forced&&['large','nested','one','desktop-1100'].includes(scene.name)){
    const forcedPng=path.join(out,scene.name+'-forced-tiles.png');forcedResult=await invoke(forced,fixture,forcedPng,scene.width,scene.height);
    assert.equal(forcedResult.status,0,forcedResult.stderr);const a=PNG.sync.read(fs.readFileSync(forcedPng)),b=PNG.sync.read(fs.readFileSync(path.join(out,scene.name+'-native.png')));
    assert(a.data.equals(b.data),'forced smaller tiles introduce seam '+scene.name);
  }
  const ref=await page.evaluate(scene=>{
   const draw=(commands,width,height)=>{
    const c=document.createElement('canvas');c.width=width;c.height=height;const ctx=c.getContext('2d');
    for(const o of commands){
     if(o.op==='save'){ctx.save();continue;}
     if(o.op==='restore'){ctx.restore();continue;}
     if(o.op==='clip'){ctx.beginPath();for(const s of o.segments){if(s[0]==='M')ctx.moveTo(s[1],s[2]);else if(s[0]==='L')ctx.lineTo(s[1],s[2]);else ctx.closePath();}ctx.clip();continue;}
     ctx.save();ctx.globalAlpha=o.alpha??1;
     if(o.op==='rect'){ctx.fillStyle=o.color;ctx.fillRect(o.x,o.y,o.width,o.height);}
     else if(o.op==='image'){
      ctx.setTransform(...o.transform);ctx.filter=o.canvasFilter;
      if(ctx.filter!==o.canvasFilter)throw Error('reference filter not accepted '+o.canvasFilter);
      ctx.drawImage(draw(o.commands,o.canvasWidth,o.canvasHeight),o.sourceX,o.sourceY,o.sourceWidth,o.sourceHeight,o.x,o.y,o.width,o.height);
     }else throw Error('unknown fixture command');
     ctx.restore();
    }
    return c;
   };
   return draw(scene.commands,scene.width,scene.height).toDataURL('image/png');
  },scene);
  const referenceBytes=Buffer.from(ref.split(',')[1],'base64');fs.writeFileSync(path.join(out,scene.name+'-chromium.png'),referenceBytes);
  const a=PNG.sync.read(fs.readFileSync(path.join(out,scene.name+'-native.png'))),b=PNG.sync.read(referenceBytes);
  assert.equal(a.width,b.width);assert.equal(a.height,b.height);
  let exact=0,sum=0,max=0,alphaA=0,alphaB=0,activeSum=0,activePixels=0;const counts=Array(256).fill(0),activeCounts=Array(256).fill(0);const bg=scene.commands[0].op==='rect'?scene.commands[0].color.slice(1).match(/../g).map(x=>parseInt(x,16)):null;const diff=new PNG({width:a.width,height:a.height});
  for(let i=0;i<a.data.length;i+=4){
   let m=0;const active=bg?bg.some((c,k)=>a.data[i+k]!==c||b.data[i+k]!==c):a.data[i+3]!==0||b.data[i+3]!==0;if(active)activePixels++;
   for(let k=0;k<4;k++){
    const va=k===3?a.data[i+k]:Math.round(a.data[i+k]*a.data[i+3]/255);
    const vb=k===3?b.data[i+k]:Math.round(b.data[i+k]*b.data[i+3]/255);
    const d=Math.abs(va-vb);counts[d]++;sum+=d;if(active){activeCounts[d]++;activeSum+=d;}max=Math.max(max,d);m=Math.max(m,d);
   }
   if(!m)exact++;alphaA+=a.data[i+3];alphaB+=b.data[i+3];diff.data[i]=255;diff.data[i+1]=diff.data[i+2]=255-Math.min(255,m*10);diff.data[i+3]=255;
  }
  let accum=0,p99=0;for(;p99<counts.length;p99++){accum+=counts[p99];if(accum>=.99*a.data.length)break;}
  let activeTotal=0,activeP99=0;for(;activeP99<activeCounts.length;activeP99++){activeTotal+=activeCounts[activeP99];if(activeTotal>=.99*activePixels*4)break;}const activeMae=activeSum/Math.max(1,activePixels*4);
  const mae=sum/a.data.length,alphaMassDelta=Math.abs(alphaA-alphaB)/Math.max(1,alphaB);
  const row={name:scene.name,pixels:a.width*a.height,exactPremultipliedPixels:exact,mae,p99,max,activePixels,activeMae,activeP99,alphaMassDelta,oldRefused:true,actualGtk:true,nativeReplay:native.metrics,nativePssKiB:native.peakPssKiB,priorReplay:priorResult?.metrics,priorPssKiB:priorResult?.peakPssKiB,priorRefused:scene.newTiled&&priorResult?.status===1,forcedReplay:forcedResult?.metrics,forcedPssKiB:forcedResult?.peakPssKiB,forcedExact:!!forcedResult};
  if(prior&&['large','desktop-1100'].includes(scene.name)){
    const samples={candidate:[{replayUs:native.metrics?.replayUs,pssKiB:native.peakPssKiB}],prior:priorResult?.status===0?[{replayUs:priorResult.metrics?.replayUs,pssKiB:priorResult.peakPssKiB}]:[]};
    for(let trial=1;trial<3;trial++){
      const order=scene.newTiled?['candidate']:trial%2?['prior','candidate']:['candidate','prior'];
      for(const mode of order){
        const png=path.join(out,scene.name+'-'+mode+'-repeat'+trial+'.png'),result=await invoke(mode==='prior'?prior:candidate,fixture,png,scene.width,scene.height);
        assert.equal(result.status,0,result.stderr);assert(a.data.equals(PNG.sync.read(fs.readFileSync(png)).data),'repeat pixels differ '+scene.name);
        samples[mode].push({replayUs:result.metrics?.replayUs,pssKiB:result.peakPssKiB});
      }
    }
    const median=arr=>arr.length?arr.map(x=>x.replayUs).sort((a,b)=>a-b)[Math.floor(arr.length/2)]:null;
    row.matchedSamples=samples;row.medianReplayUs={candidate:median(samples.candidate),prior:median(samples.prior)};
  }
  report.scenes.push(row);console.log('NATIVE_BLUR_MATCH',JSON.stringify(row));fs.writeFileSync(path.join(out,scene.name+'-diff.png'),PNG.sync.write(diff));
  if(scene.name==='zero')assert.equal(exact,row.pixels,'blur(0px) exact identity');
  else {assert(mae<=1.5,scene.name+' mean error '+mae);assert(p99<=6,scene.name+' p99 '+p99);assert(activeMae<=2.5,scene.name+' active mean error '+activeMae);assert(activeP99<=8,scene.name+' active p99 '+activeP99);assert(alphaMassDelta<=.05,scene.name+' alpha area '+alphaMassDelta);}
  if(scene.name==='transparent-spill'){
   const alpha=(p,x,y)=>p.data[(y*p.width+x)*4+3];
   assert(alpha(a,35,47)>0&&alpha(b,35,47)>0,'blur must spill beyond source rect');
   assert.equal(alpha(a,0,0),0);assert.equal(alpha(b,0,0),0);
  }
 }
 for(const [name,cmd] of failures){
  const fixture=path.join(out,'negative-'+name+'.json'),png=path.join(out,'negative-'+name+'.png');fs.writeFileSync(fixture,JSON.stringify(Array.isArray(cmd)?cmd:[cmd]));
  const result=await invoke(candidate,fixture,png,128,128);assert.equal(result.status,1,JSON.stringify(result));assert(!fs.existsSync(png));assert.match(result.stderr,/Unsupported or malformed paint command/);
  if(name==='aggregate-surface-cap')assert.match(result.stderr,/Unsupported or malformed paint command 1[4-6]: image/,'aggregate guard must reject only after admitted prefix');
  report.refusals.push({name,rejected:true,stderr:result.stderr.slice(-500)});console.log('NATIVE_BLUR_REJECTED',name);
 }
 console.log('NATIVE_BOUNDED_BLUR_REFERENCE_PASS');
}finally{
 fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');await browser.close();
}
