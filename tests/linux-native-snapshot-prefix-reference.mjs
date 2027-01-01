import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';
import {PNG} from 'pngjs';import pw from './cdp.mjs';
const [binary,out]=process.argv.slice(2),cases=JSON.parse(fs.readFileSync(path.join(out,'fixtures.json'),'utf8'));
const invoke=(name,png,w,h)=>spawnSync(binary,[path.join(out,name+'.json'),path.join(out,png),String(w),String(h)],{encoding:'utf8',timeout:20000});
const browser=await pw.chromium.launch(),report=[];
try{
 const page=await browser.newPage({viewport:{width:800,height:600}});await page.goto('about:blank');
 for(const s of cases){
  const raw=invoke(s.name+'-raw',s.name+'-raw.png',s.width,s.height);
  assert.equal(raw.status,1,raw.stderr);assert.match(raw.stderr,/Replay unbalanced save depth level=\d+ depth=6/);
  assert(!fs.existsSync(path.join(out,s.name+'-raw.png')));
  const fixed=invoke(s.name+'-fixed',s.name+'-native.png',s.width,s.height);
  assert.equal(fixed.status,0,fixed.stderr);assert.match(fixed.stdout,/GTK_DRAW_CALLBACK_OK/);
  // Independent browser Canvas2D operations; actual save stack remains live
  // while drawing the source into the intermediate, then restores occur on
  // source after the copy (which must not change the captured pixels).
  const data=await page.evaluate(s=>{
   const make=(w,h)=>{const c=document.createElement('canvas');c.width=w;c.height=h;return c;};
   const copy=s.name==='copy',width=copy?120:640,height=copy?80:400;
   const source=make(width,height),c=source.getContext('2d');
   c.fillStyle='#d03040';c.fillRect(0,0,width,height);
   for(let i=0;i<6;i++){c.save();c.translate(1,1);c.beginPath();c.rect(3,2,width-12,height-12);c.clip();}
   c.fillStyle='#20a060';c.fillRect(0,0,width,height);
   const stage=make(copy?120:80,copy?80:11),stageCtx=stage.getContext('2d');
   if(copy)stageCtx.drawImage(source,0,0);else stageCtx.drawImage(source,0,0,640,88,0,0,80,11);
   for(let i=0;i<6;i++)c.restore();c.fillStyle='#2040d0';c.fillRect(0,0,width,height);
   const root=make(s.width,s.height);
   if(copy)root.getContext('2d').drawImage(stage,0,0);
   else{const blur=make(80,11),ctx=blur.getContext('2d');ctx.filter='blur(1px)';ctx.drawImage(stage,0,0);root.getContext('2d').drawImage(blur,0,0,640,88);}
   return root.toDataURL('image/png');
  },s);
  const png=Buffer.from(data.split(',')[1],'base64');fs.writeFileSync(path.join(out,s.name+'-chromium.png'),png);
  const a=PNG.sync.read(fs.readFileSync(path.join(out,s.name+'-native.png'))),b=PNG.sync.read(png);assert.equal(a.width,b.width);assert.equal(a.height,b.height);
  let exact=0,sum=0,max=0;for(let i=0;i<a.data.length;i+=4){let m=0;for(let k=0;k<4;k++){let x=k===3?a.data[i+k]:Math.round(a.data[i+k]*a.data[i+3]/255),y=k===3?b.data[i+k]:Math.round(b.data[i+k]*b.data[i+3]/255);let d=Math.abs(x-y);m=Math.max(m,d);sum+=d;}if(!m)exact++;max=Math.max(max,m);}
  const result={...s,pixels:a.width*a.height,exact,mean:sum/a.data.length,max,rawRefused:true};
  report.push(result);console.log('NATIVE_SNAPSHOT_PREFIX_MATCH',JSON.stringify(result));
  if(s.name==='copy'){assert.equal(exact,result.pixels,'direct copy exact');}
  else{
   // Characterize known native-vs-browser blur/sampling approximations,
   // independently require the core interior green and no later blue repaint.
   const px=(p,x,y)=>Array.from(p.data.slice(4*(y*p.width+x),4*(y*p.width+x)+4));
   const nativeCenter=px(a,320,44),browserCenter=px(b,320,44);
   assert(nativeCenter[1]>140&&browserCenter[1]>140&&nativeCenter[2]<120&&browserCenter[2]<120,'both retained green snapshot, not later blue source');
   assert(Math.max(...nativeCenter.map((v,k)=>Math.abs(v-browserCenter[k])))<=8,'center retained raster agreement');
  }
 }
 for(const [name,reason] of [['nested-underflow',/restore underflow/],['reset-underflow',/restore underflow/],['root-unbalanced',/unbalanced save depth level=0/],['nested-overflow',/save overflow/]]){
  const r=invoke(name,name+'.png',120,80);assert.equal(r.status,1,r.stderr);assert.match(r.stderr,reason);assert(!fs.existsSync(path.join(out,name+'.png')));
  console.log('NATIVE_SNAPSHOT_MALFORMED_REFUSED',name);
 }
 console.log('NATIVE_SNAPSHOT_PREFIX_STRICT_REPLAY_PASS');
}finally{fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));await browser.close();}
