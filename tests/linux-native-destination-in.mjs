import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';
import {PNG} from 'pngjs';import pw from './cdp.mjs';
const [baseline,candidate,out]=process.argv.slice(2);fs.mkdirSync(out,{recursive:true});
const rect=(x,y,width,height,color,alpha=1)=>({op:'rect',x,y,width,height,color,alpha});
const clip=(x,y,w,h)=>({op:'clip',segments:[['M',x,y],['L',x+w,y],['L',x+w,y+h],['L',x,y+h],['Z']]});
const image=(x,y,w,h,commands,op='destination-in',alpha=1,transform=[1,0,0,1,0,0])=>({op:'image',x,y,width:w,height:h,sourceX:0,sourceY:0,sourceWidth:Math.ceil(w),sourceHeight:Math.ceil(h),canvasWidth:Math.ceil(w),canvasHeight:Math.ceil(h),commands,alpha,imageSmoothingEnabled:true,imageSmoothingQuality:'low',transform,compositeOperation:op});
const scenarios=[
 {name:'transparent-outside',width:120,height:100,commands:[rect(0,0,120,100,'#dd4411'),image(30,20,50,50,[rect(10,5,25,30,'#ffffff')])],probes:[[5,5],[31,21],[45,30],[85,80]]},
 {name:'partial-alpha',width:120,height:100,commands:[rect(0,0,120,100,'#3399cc',.8),image(10,10,70,70,[rect(0,0,35,70,'#000000',.5),rect(35,0,35,70,'#ff0000',1)],'destination-in',.5)],probes:[[1,1],[20,20],[60,20],[100,90]]},
 {name:'clip',width:120,height:100,commands:[rect(0,0,120,100,'#119966'),{op:'save'},clip(20,20,75,55),image(35,25,50,35,[rect(0,0,25,35,'#ffffff')]),{op:'restore'}],probes:[[5,5],[25,25],[45,45],[75,45],[100,90]]},
 {name:'zero-alpha',width:120,height:100,commands:[rect(0,0,120,100,'#dd4411'),{op:'save'},clip(20,20,80,65),image(40,40,25,25,[rect(0,0,25,25,'#fff')],'destination-in',0),{op:'restore'}],probes:[[5,5],[25,25],[50,50],[100,90]]},
 {name:'translated',width:160,height:140,commands:[rect(0,0,160,140,'#2255aa'),image(10,10,60,50,[rect(0,0,60,25,'#ffffff')],'destination-in',1,[1,0,0,1,20,15])],probes:[[5,5],[35,30],[35,75],[80,40]]},
 {name:'source-over-ceil-control',sourceOverControl:true,width:960,height:871,commands:[rect(0,0,960,871,'#19334d'),image(0,0,960,870.596,[rect(0,0,960,871,'#cc6600')],'source-over')],probes:[[5,5],[500,400],[900,869],[900,870]]},
 {name:'nested-ceil-geometry',width:960,height:871,commands:[rect(0,0,960,871,'#19334d'),image(0,0,960,870.596,[rect(0,0,960,871,'#cc6600'),image(0,0,960,870.596,[rect(0,0,960,871,'#ffffff'),rect(0,0,1,1,'#ffffff')])],'source-over')],probes:[[5,5],[500,400],[900,869],[900,870]]},
 {name:'fractional-mask-partial',width:200,height:150,commands:[rect(0,0,200,150,'#ee7755'),image(15,22,120,99.596,[rect(0,0,60,100,'#ffffff'),rect(60,0,60,100,'#ffffff',.5)])],probes:[[2,2],[30,30],[100,30],[30,120],[30,121],[30,122],[190,140]]},
 {name:'fractional-mask-low-edge',width:200,height:150,commands:[rect(0,0,200,150,'#ee7755'),image(15,22,119.404,99.404,[rect(0,0,120,100,'#ffffff')])],probes:[[2,2],[30,30],[134,30],[133,30],[30,120],[30,121],[30,122],[190,140]]},
];
const bad=[
 ['crop',{...image(0,0,80,40,[]),sourceX:1,sourceWidth:79}],
 ['external',{...image(0,0,80,40,[]),imageId:'not-admitted'}],
 ['arbitrary-scale',{...image(0,0,80,40,[]),width:40}],
 ['rotated',{...image(0,0,80,40,[]),transform:[0,1,-1,0,0,0]}],
 ['fractional-origin',image(.25,0,80,40,[])],
 ['non-image',{...rect(0,0,80,40,'#fff'),compositeOperation:'destination-in'}],
 ['filter',{...image(0,0,80,40,[]),canvasFilter:'blur(1px)'}],
 ['bad-alpha',{...image(0,0,80,40,[]),alpha:'0.5'}],
 ['unsupported-composite',{...image(0,0,80,40,[]),compositeOperation:'destination-out'}],
 ['other-composite',{...image(0,0,80,40,[]),compositeOperation:'xor'}],
];
const invoke=(binary,input,png,w,h)=>spawnSync(binary,[input,png,String(w),String(h)],{encoding:'utf8',timeout:20000});
const browser=await pw.chromium.launch();const report={scenes:[],refusals:[]};
try{
 const page=await browser.newPage({viewport:{width:1024,height:940}});await page.goto('about:blank');
 for(const s of scenarios){
  const input=path.join(out,s.name+'.json'),nativePath=path.join(out,s.name+'-native.png');fs.writeFileSync(input,JSON.stringify(s.commands));
  const old=invoke(baseline,input,path.join(out,s.name+'-old.png'),s.width,s.height);
  if(s.sourceOverControl){assert.equal(old.status,0,old.stderr);assert.match(old.stdout,/GTK_DRAW_CALLBACK_OK/);}
  else {assert.equal(old.status,1,old.stderr);assert.match(old.stderr,/composite=destination-in/);assert(!fs.existsSync(path.join(out,s.name+'-old.png')));}
  const n=invoke(candidate,input,nativePath,s.width,s.height);assert.equal(n.status,0,n.stderr);assert.match(n.stdout,/GTK_DRAW_CALLBACK_OK/);
  const png=await page.evaluate(s=>{
   const draw=(commands,width,height)=>{
    const c=document.createElement('canvas');c.width=width;c.height=height;const ctx=c.getContext('2d');
    for(const o of commands){
     if(o.op==='save'){ctx.save();continue;}if(o.op==='restore'){ctx.restore();continue;}
     if(o.op==='clip'){ctx.beginPath();for(const a of o.segments){if(a[0]==='M')ctx.moveTo(a[1],a[2]);else if(a[0]==='L')ctx.lineTo(a[1],a[2]);else ctx.closePath();}ctx.clip();continue;}
     ctx.save();ctx.globalAlpha=o.alpha??1;ctx.globalCompositeOperation=o.compositeOperation??'source-over';
     if(o.op==='rect'){ctx.fillStyle=o.color;ctx.fillRect(o.x,o.y,o.width,o.height);}
     else if(o.op==='image'){ctx.setTransform(...o.transform);ctx.drawImage(draw(o.commands,o.canvasWidth,o.canvasHeight),o.sourceX,o.sourceY,o.sourceWidth,o.sourceHeight,o.x,o.y,o.width,o.height);}
     ctx.restore();
    }
    return c;
   };return draw(s.commands,s.width,s.height).toDataURL('image/png');
  },s);
  const ref=Buffer.from(png.split(',')[1],'base64');fs.writeFileSync(path.join(out,s.name+'-chromium.png'),ref);
  const a=PNG.sync.read(fs.readFileSync(nativePath)),b=PNG.sync.read(ref),diff=new PNG({width:a.width,height:a.height});
  let exact=0,mae=0,max=0;const distribution=Array(256).fill(0);
  const pixel=(p,x,y)=>Array.from(p.data.subarray((y*p.width+x)*4,(y*p.width+x)*4+4));
  const premul=(rgba,k)=>k===3?rgba[3]:Math.round(rgba[k]*rgba[3]/255);
  for(let i=0;i<a.data.length;i+=4){
   let m=0;for(let k=0;k<4;k++){
    const x=k===3?a.data[i+k]:Math.round(a.data[i+k]*a.data[i+3]/255);
    const y=k===3?b.data[i+k]:Math.round(b.data[i+k]*b.data[i+3]/255);const d=Math.abs(x-y);distribution[d]++;m=Math.max(m,d);mae+=d;
   }if(!m)exact++;max=Math.max(max,m);diff.data[i]=255;diff.data[i+1]=diff.data[i+2]=255-Math.min(255,m*10);diff.data[i+3]=255;
  }
  let count=0,p99=0;for(;p99<distribution.length;p99++){count+=distribution[p99];if(count>=a.data.length*.99)break;}
  const probes=s.probes.map(([x,y])=>({x,y,native:pixel(a,x,y),reference:pixel(b,x,y)}));
  const row={name:s.name,pixels:a.width*a.height,exactPremultipliedPixels:exact,mae:mae/a.data.length,p99,max,probes,oldRefused:!s.sourceOverControl,actualGtk:true};
  report.scenes.push(row);console.log('NATIVE_MASK_MATCH',JSON.stringify(row));fs.writeFileSync(path.join(out,s.name+'-diff.png'),PNG.sync.write(diff));
  if(s.sourceOverControl){
   assert(a.data.equals(PNG.sync.read(fs.readFileSync(path.join(out,s.name+'-old.png'))).data),'pre-existing source-over control changed');
   row.baselineSourceOverExactToCandidate=true;
  }else if(s.name==='nested-ceil-geometry'){
   // The outer source-over image already has a fractional edge discrepancy
   // in exact L12. The inner destination-in is equivalent iff the candidate
   // nested image is pixel-identical to the independent old/new control.
   const control=PNG.sync.read(fs.readFileSync(path.join(out,'source-over-ceil-control-native.png')));
   assert(a.data.equals(control.data),'inner mask altered pre-existing outer rounding');
   row.maskEquivalentToSourceOverControl=true;
  }else if(s.name==='partial-alpha'||s.name==='fractional-mask-partial'){assert(max<=1,s.name+' alpha quantization');}
  else assert.equal(exact,row.pixels,s.name+' exact mask');
  // Probe outside the mask, inside opaque/multiplied regions and the true
  // clip. Fractional edge is separately compared by full-image tolerance.
  for(const p of probes){
   const fractional=((s.name==='nested-ceil-geometry'||s.sourceOverControl)&&p.y===870);
   if(!fractional)for(let k=0;k<4;k++)assert(Math.abs(premul(p.native,k)-premul(p.reference,k))<=1,s.name+' probe '+JSON.stringify(p));
  }
  if(s.name==='transparent-outside')assert.equal(pixel(a,5,5)[3],0);
  if(s.name==='clip'){assert.equal(pixel(a,5,5)[3],255);assert.equal(pixel(a,25,25)[3],0);}
  if(s.name==='zero-alpha'){assert.equal(pixel(a,5,5)[3],255);assert.equal(pixel(a,50,50)[3],0);}
 }
 for(const [name,cmd] of bad){
  const input=path.join(out,'negative-'+name+'.json'),png=path.join(out,'negative-'+name+'.png');fs.writeFileSync(input,JSON.stringify([cmd]));
  const r=invoke(candidate,input,png,128,128);assert.equal(r.status,1,JSON.stringify(r));assert(!fs.existsSync(png));assert.match(r.stderr,/Unsupported or malformed paint command/);
  report.refusals.push(name);console.log('NATIVE_MASK_REFUSED',name);
 }
 console.log('NATIVE_DESTINATION_IN_REFERENCE_PASS');
}finally{fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');await browser.close();}
