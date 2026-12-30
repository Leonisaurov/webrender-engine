import pw from './cdp.mjs';
import assert from 'node:assert/strict';

const base=process.env.BASE_URL||'http://127.0.0.1:3000';
const browser=await pw.chromium.launch({args:['--autoplay-policy=no-user-gesture-required','--no-proxy-server']});
const results=[];
const check=(name,condition,detail)=>{results.push({name,pass:!!condition,detail});assert.ok(condition,name+': '+JSON.stringify(detail));};
let page;
try {
  page=await browser.newPage({viewport:{width:1100,height:850}});
  await page.goto(base+'/?doc='+encodeURIComponent('/target/media-test/index.html')+'&vw=600&vh=480');
  await page.waitForFunction(()=>window.__ENGINE__?.ready&&window.__ENGINE__.document.getElementById('v')?._mediaSession?.media.readyState>=2,null,{timeout:15000});
  await page.evaluate(()=>{
    const e=window.__ENGINE__;
    e.scriptRuntime.evalScript(`var intrinsicProbe=document.createElement('video');intrinsicProbe.id='intrinsicProbe';intrinsicProbe.setAttribute('src','clip.webm');intrinsicProbe.setAttribute('preload','auto');intrinsicProbe.style.cssText='display:inline-block;width:auto;height:auto';document.body.appendChild(intrinsicProbe);`);
    e.flushLayout();
  });
  const before=await page.evaluate(()=>{const e=window.__ENGINE__,n=e.document.getElementById('intrinsicProbe');return {width:n._primaryBox.contentW,height:n._primaryBox.contentH};});
  await page.waitForFunction(()=>{const s=window.__ENGINE__.document.getElementById('intrinsicProbe')?._mediaSession;return s&&(s.media.readyState>=1||s.failed);},null,{timeout:15000});
  const intrinsic=await page.evaluate(()=>{const e=window.__ENGINE__,n=e.document.getElementById('intrinsicProbe'),s=n._mediaSession;e.flushLayout();const b=n._primaryBox;return {width:b.contentW,height:b.contentH,videoWidth:s.width,videoHeight:s.height,ready:s.media.readyState,failed:s.failed};});
  check('metadata replaces fallback intrinsic size and ratio',before.width===300&&before.height===150&&intrinsic.width===160&&Math.abs(intrinsic.height-90)<.1&&intrinsic.videoWidth===160&&intrinsic.videoHeight===90,intrinsic);
  await page.evaluate(()=>{const e=window.__ENGINE__;e.scriptRuntime.evalScript(`intrinsicProbe.style.cssText='display:inline-block;width:240px;height:auto;object-fit:cover';`);e.flushLayout();});
  const autoSize=await page.evaluate(()=>{const b=window.__ENGINE__.document.getElementById('intrinsicProbe')._primaryBox;return {width:b.contentW,height:b.contentH};});
  check('explicit width keeps metadata aspect ratio for auto height',autoSize.width===240&&Math.abs(autoSize.height-135)<.1,autoSize);
  await page.evaluate(()=>{const e=window.__ENGINE__;e.scriptRuntime.evalScript(`intrinsicProbe.style.cssText='display:inline-block;width:220px;height:80px;object-fit:cover;object-position:right bottom';`);e.flushLayout();});
  const explicit=await page.evaluate(()=>{const b=window.__ENGINE__.document.getElementById('intrinsicProbe')._primaryBox;return {width:b.contentW,height:b.contentH,fit:b.style.get('object-fit'),position:b.style.get('object-position')};});
  check('explicit CSS dimensions and object fit reach the replaced box',explicit.width===220&&explicit.height===80&&explicit.fit==='cover'&&explicit.position.includes('bottom'),explicit);

  await page.evaluate(()=>{
    const e=window.__ENGINE__;
    e.scriptRuntime.evalScript(`var columns=document.createElement('div');columns.id='mediaColumns';columns.style.cssText='position:fixed;left:20px;top:20px;width:200px;column-count:2;column-width:90px;column-height:40px;column-wrap:wrap;column-fill:auto;column-gap:20px;row-gap:10px;overflow:hidden';for(var i=0;i<5;i++){var p=document.createElement('p');p.textContent='Column flow item '+i;p.style.cssText='height:20px;margin:0;break-inside:avoid';columns.appendChild(p);}var columnVideo=document.createElement('video');columnVideo.id='columnVideo';columnVideo.setAttribute('src','clip.webm');columnVideo.setAttribute('preload','auto');columnVideo.style.cssText='display:block;width:80px;height:30px;break-inside:avoid';columns.appendChild(columnVideo);var tail=document.createElement('p');tail.textContent='Column flow tail';tail.style.cssText='height:20px;margin:0;break-inside:avoid';columns.appendChild(tail);document.body.appendChild(columns);`);
    e.flushLayout();
  });
  await page.waitForFunction(()=>{const n=window.__ENGINE__.document.getElementById('columnVideo'),s=n?._mediaSession;return s&&(s.media.readyState>=1||s.failed);},null,{timeout:15000});
  const columns=await page.evaluate(()=>{const e=window.__ENGINE__;e.flushLayout();const c=e.document.getElementById('mediaColumns')._primaryBox,v=e.document.getElementById('columnVideo')._primaryBox;return {columns:c.columns,videoFragments:v.multiColumnFragments?.length||1,video:[v.contentX,v.contentY,v.contentW,v.contentH],container:[c.contentX,c.contentY,c.contentW,c.contentH]};});
  check('video remains one atomic replaced item inside real wrapped multicolumn layout',columns.columns?.count>=2&&columns.videoFragments===1&&columns.video[2]===80&&columns.video[3]===30,columns);

  await page.evaluate(()=>{
    const e=window.__ENGINE__;
    e.scriptRuntime.evalScript(`var clipBox=document.createElement('div');clipBox.id='mediaClip';clipBox.style.cssText='position:fixed;left:40px;top:40px;width:120px;height:60px;overflow:auto;border-radius:12px;transform:translate(30px,20px);background:#000';document.body.appendChild(clipBox);clipBox.appendChild(intrinsicProbe);intrinsicProbe.style.cssText='position:relative;z-index:1;display:block;width:160px;height:90px;object-fit:fill;border-radius:24px';intrinsicProbe.setAttribute('controls','');clipBox.scrollTop=0;intrinsicProbe.currentTime=0;`);
    e.flushLayout();e.paint();
  });
  await page.waitForFunction(()=>{const s=window.__ENGINE__.document.getElementById('intrinsicProbe')._mediaSession;return s&&!s.media.seeking;},null,{timeout:10000});
  const clipPixels=await page.evaluate(()=>{const e=window.__ENGINE__,b=e.document.getElementById('intrinsicProbe')._primaryBox,c=e.canvas.getContext('2d'),d=e.dpr,at=(x,y)=>Array.from(c.getImageData(Math.round(x*d),Math.round(y*d),1,1).data);e.flushLayout();e.paint();return {center:at(150,105),roundedCorner:at(82,62),outsideClip:at(200,80),box:[b.contentX,b.contentY,b.contentW,b.contentH],parent:[e.document.getElementById('mediaClip')._primaryBox.x,e.document.getElementById('mediaClip')._primaryBox.y,e.document.getElementById('mediaClip')._primaryBox.width,e.document.getElementById('mediaClip')._primaryBox.height],transform:e.document.getElementById('mediaClip')._primaryBox.transform};});
  const outsideShowsFrame=clipPixels.outsideClip[0]>200&&clipPixels.outsideClip[1]<40&&clipPixels.outsideClip[2]<40;
  check('own rounded clip and nested overflow clip constrain decoded frame pixels',clipPixels.center[0]>200&&clipPixels.center[1]<40&&clipPixels.roundedCorner[0]<40&&!outsideShowsFrame,clipPixels);

  const scrollControl=await page.evaluate(async()=>{const e=window.__ENGINE__,box=e.document.getElementById('intrinsicProbe')._primaryBox,clip=e.document.getElementById('mediaClip'),r=e.canvas.getBoundingClientRect();await e.scriptRuntime.evalScript('var nestedClickCount=0;intrinsicProbe.addEventListener("click",function(){nestedClickCount++});clipBox.scrollTop=20');e.flushLayout();const transform=clip._primaryBox.transform,x=box.contentX+(transform?.e||0)+8,y=box.contentY+(transform?.f||0)-(clip._scrollY||0)+70,hit=e.input?.hit({clientX:x,clientY:y,docX:x,docY:y}),point={x:r.left+x*r.width/e.viewport.width,y:r.top+y*r.height/e.viewport.height};await e.scriptRuntime.evalScript('intrinsicProbe.pause()');return {point,paused:e.document.getElementById('intrinsicProbe')._mediaSession.media.paused,scrollTop:clip._scrollY,transform,enginePoint:[x,y],hit:hit&&{id:hit.element?.id,tag:hit.element?.tagName,localX:hit.localX,localY:hit.localY}};});
  await page.send('Input.dispatchMouseEvent',{type:'mousePressed',...scrollControl.point,button:'left',clickCount:1});
  await page.send('Input.dispatchMouseEvent',{type:'mouseReleased',...scrollControl.point,button:'left',clickCount:1});
  let playbackStarted=true;try{await page.waitForFunction(()=>!window.__ENGINE__.document.getElementById('intrinsicProbe')._mediaSession.media.paused,null,{timeout:5000});}catch{playbackStarted=false;}
  const nested=await page.evaluate(()=>{const e=window.__ENGINE__,s=e.document.getElementById('intrinsicProbe')._mediaSession;return {paused:s.media.paused,ready:s.media.readyState,failed:s.failed,scrollTop:e.document.getElementById('mediaClip')._scrollY,clicks:e.scriptRuntime.evalScript('nestedClickCount')}});
  check('control hit testing follows nested scroll and transformed ancestor',playbackStarted&&!nested.paused&&nested.scrollTop===20,{...scrollControl,nested});
  await page.evaluate(()=>window.__ENGINE__.scriptRuntime.evalScript('intrinsicProbe.pause()'));

  await page.evaluate(()=>{
    const e=window.__ENGINE__;
    e.scriptRuntime.evalScript(`var overlay=document.createElement('canvas');overlay.id='mediaCanvas';overlay.width=30;overlay.height=30;overlay.style.cssText='position:absolute;left:40px;top:15px;width:30px;height:30px;z-index:2';clipBox.appendChild(overlay);var gx=overlay.getContext('2d');gx.fillStyle='#00ff00';gx.fillRect(0,0,30,30);`);
    e.flushLayout();e.paint();
  });
  const mixed=await page.evaluate(()=>{const e=window.__ENGINE__,b=e.document.getElementById('mediaCanvas')._primaryBox,p=e.document.getElementById('mediaClip')._primaryBox,c=e.canvas.getContext('2d'),d=e.dpr,t=p.transform||{e:0,f:0},clip=e.document.getElementById('mediaClip');const x=b.contentX+15+t.e-(clip._scrollX||0),y=b.contentY+15+t.f-(clip._scrollY||0);return {pixel:Array.from(c.getImageData(Math.round(x*d),Math.round(y*d),1,1).data),sample:[x,y],transform:t,scroll:[clip._scrollX||0,clip._scrollY||0],graphics:e.scriptRuntime.graphicsStats,media:e.media.size};});
  check('Media and Canvas 2D coexist in the same Aurora paint tree',mixed.pixel[1]>220&&mixed.pixel[0]<40&&mixed.graphics.contexts===1&&mixed.media>=2,mixed);
  await page.evaluate(()=>{const e=window.__ENGINE__;e.scriptRuntime.evalScript(`overlay.remove();var frameMutations=0;var frameObserver=new MutationObserver(function(r){frameMutations+=r.length});frameObserver.observe(document.body,{subtree:true,childList:true,attributes:true,characterData:true});`);e.flushLayout();e.paint();});
  const red=await page.evaluate(()=>{const e=window.__ENGINE__,b=e.document.getElementById('intrinsicProbe')._primaryBox,c=e.canvas.getContext('2d'),d=e.dpr;return Array.from(c.getImageData(Math.round((b.contentX+80)*d),Math.round((b.contentY+45)*d),1,1).data);});
  await page.evaluate(()=>window.__ENGINE__.scriptRuntime.evalScript('intrinsicProbe.currentTime=2.25'));
  await page.waitForFunction(()=>{const m=window.__ENGINE__.document.getElementById('intrinsicProbe')._mediaSession.media;return !m.seeking&&Math.abs(m.currentTime-2.25)<.04;},null,{timeout:10000});
  await page.waitForTimeout(150);
  const frame=await page.evaluate(()=>{const e=window.__ENGINE__,b=e.document.getElementById('intrinsicProbe')._primaryBox,c=e.canvas.getContext('2d'),d=e.dpr;e.flushLayout();e.paint();return {pixel:Array.from(c.getImageData(Math.round((b.contentX+80)*d),Math.round((b.contentY+45)*d),1,1).data),mutations:e.scriptRuntime.evalScript('frameMutations'),dirtyCanvas:e.dirtyCanvasNodes.size,fullDirty:e.dirtyPaint};});
  check('decoded frame repaint changes pixels without DOM mutation',red[0]>200&&frame.pixel[2]>180&&frame.pixel[0]<40&&frame.mutations===0, {red,frame});

  const cleanup=await page.evaluate(async()=>{const e=window.__ENGINE__,old=e.document.getElementById('intrinsicProbe')._mediaSession.media,oldRuntime=e.scriptRuntime;await e.loadDocument('<body>replacement</body>',location.origin+'/media-layout-next');const nextRuntime=await e.ensureScriptRuntime();return {sessions:e.media.size,graphics:nextRuntime.graphicsStats,oldRuntimeDisposed:oldRuntime.ctx===null,oldSrc:old.src,oldPaused:old.paused};});
  check('document replacement independently disposes Media and Graphics',cleanup.sessions===0&&cleanup.graphics.contexts===0&&cleanup.oldRuntimeDisposed&&cleanup.oldSrc===''&&cleanup.oldPaused,cleanup);
  console.log(JSON.stringify(results,null,2));
} finally { await browser.close(); }
