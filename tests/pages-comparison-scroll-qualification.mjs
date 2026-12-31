import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
const {chromium,firefox}=createRequire(import.meta.url)(process.env.PW_DIR);
const base='http://127.0.0.1:18402/webrender-engine/';
const url=base+'?vw=1440&vh=900&doc='+encodeURIComponent('/webrender-engine/target/index.html?static=1');
const results=[];
await mkdir('artifacts/comparison-scroll',{recursive:true});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
for (const type of [chromium,firefox]) {
  const browser=await type.launch({headless:true});
  try {
    const context=await browser.newContext({viewport:{width:1280,height:900},deviceScaleFactor:1,hasTouch:true});
    const page=await context.newPage();
    page.setDefaultTimeout(30000);
    const kind=type.name();
    const wait=async fn=>page.waitForFunction(fn,null,{timeout:30000});
    const geom=()=>page.evaluate(()=>{
      const e=window.__ENGINE__,stage=document.querySelector('#stage'),canvas=document.querySelector('#document-canvas'),frame=document.querySelector('#reference-frame'),wrap=document.querySelector('.canvas-wrap');
      const rect=x=>{const r=x.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};
      let ref=null;try{if(!frame.hidden&&frame.contentDocument)ref={width:frame.contentWindow.innerWidth,height:frame.contentWindow.innerHeight,y:frame.contentWindow.scrollY};}catch{}
      return {mode:wrap.dataset.comparisonMode,stage:rect(stage),toolbar:rect(document.querySelector('#comparison-toolbar')),canvas:rect(canvas),frame:rect(frame),wrap:rect(wrap),stageSize:[stage.clientWidth,stage.clientHeight,stage.scrollWidth,stage.scrollHeight],stageScroll:[stage.scrollLeft,stage.scrollTop],outerScroll:[window.scrollX,window.scrollY],docSize:[document.documentElement.clientWidth,document.documentElement.clientHeight,document.documentElement.scrollWidth,document.documentElement.scrollHeight],viewport:e.viewport,guestY:e.rootScroll.y,ref,overflow:getComputedStyle(stage).overflow};
    });
    const contained=g=>{
      assert.equal(g.overflow,'clip');
      assert.deepEqual(g.stageScroll,[0,0],JSON.stringify(g));assert.deepEqual(g.outerScroll,[0,0],JSON.stringify(g));
      assert.ok(g.stageSize[2]<=g.stageSize[0]+1 && g.stageSize[3]<=g.stageSize[1]+1,JSON.stringify(g));
      assert.ok(g.docSize[2]<=g.docSize[0]+1 && g.docSize[3]<=g.docSize[1]+1,JSON.stringify(g));
      assert.ok(g.wrap.left>=g.stage.left-1 && g.wrap.right<=g.stage.right+1 && g.wrap.top>=g.toolbar.bottom-1 && g.wrap.bottom<=g.stage.bottom+1,JSON.stringify(g));
      assert.ok(g.canvas.width>1&&g.canvas.height>1);
      if(g.ref){assert.equal(g.ref.width,g.viewport.width);assert.equal(g.ref.height,g.viewport.height);assert.ok(Math.abs(g.frame.width-g.canvas.width)<1&&Math.abs(g.frame.height-g.canvas.height)<1);}
    };
    const mode=async name=>{
      await page.locator('[data-compare-mode="'+name+'"]').click();
      if(name==='side'||name==='wipe') await wait(()=>document.querySelector('.canvas-wrap').dataset.referenceLinked==='true');
      if(name==='reference')await wait(()=>!!document.getElementById('reference-frame').contentDocument?.body && !document.getElementById('reference-frame').hidden);
      await sleep(140);
      const g=await geom();contained(g);return g;
    };
    const wheel=async(half,delta,linked)=>{
      const before=await geom(),r=half==='ref'&&before.mode==='side'?before.frame:before.canvas;
      const x=r.left+r.width*(before.mode==='wipe'?(half==='ref'?.78:.22):.5),y=r.top+r.height*.55;
      await page.mouse.move(x,y);await page.mouse.wheel(0,delta);
      await page.waitForFunction(({old,delta,linked})=>{
        const e=window.__ENGINE__,rw=document.getElementById('reference-frame').contentWindow;
        const y=e.rootScroll.y;
        return (delta>0?y>old+5:y<old-5) && (!linked||Math.abs(y-rw.scrollY)<2);
      },{old:before.guestY,delta,linked},{timeout:30000});
      const after=await geom();contained(after);
      return {half,mode:before.mode,before:before.guestY,after:after.guestY,ref:after.ref?.y};
    };
    await page.goto(url,{waitUntil:'domcontentloaded'});await wait(()=>window.__ENGINE__?.ready===true);
    await sleep(150);
    const start=await geom();await writeFile(`artifacts/comparison-scroll/${kind}-start.json`,JSON.stringify(start,null,2));await page.screenshot({path:`artifacts/comparison-scroll/${kind}-start.png`});contained(start);
    assert.equal(start.viewport.width,1440);assert.equal(start.viewport.height,900);
    const input=[await wheel('aurora',130,false)];
    // A real wheel outside the rendered surface must never shift panel/native scroll.
    const gutter=await geom();await page.mouse.move(gutter.stage.left+3,gutter.toolbar.top+5);await page.mouse.wheel(0,240);await sleep(180);
    const afterGutter=await geom();contained(afterGutter);
    assert.equal(afterGutter.guestY,gutter.guestY);
    for(const name of ['wipe','side']){
      await mode(name);
      input.push(await wheel('aurora',120,true),await wheel('ref',120,true),await wheel('ref',-70,true));
    }
    const ref=await mode('reference');
    const oldRef=ref.ref.y;await page.mouse.move(ref.frame.left+ref.frame.width*.5,ref.frame.top+ref.frame.height*.6);await page.mouse.wheel(0,210);
    await page.waitForFunction(old=>document.getElementById('reference-frame').contentWindow.scrollY>old+5,oldRef);
    const refAfter=await geom();contained(refAfter);assert.equal(refAfter.guestY,ref.guestY);
    await mode('aurora');
    await page.setViewportSize({width:414,height:896});
    await page.evaluate(()=>window.__auroraSetViewport(390,844));
    await sleep(200);const narrow=await geom();contained(narrow);
    assert.equal(narrow.viewport.width,390);assert.equal(narrow.viewport.height,844);
    input.push(await wheel('aurora',130,false));
    const narrowWipe=await mode('wipe');input.push(await wheel('ref',100,true));
    const narrowSide=await mode('side');input.push(await wheel('aurora',100,true),await wheel('ref',100,true));
    await page.screenshot({path:'artifacts/comparison-scroll/'+kind+'-narrow-side.png'});
    await mode('aurora');
    const touchBefore=await geom(),r=touchBefore.canvas;
    const x=r.left+r.width*.5,y=r.top+r.height*.75,dy=Math.min(65,r.height*.3);
    let touchEvidence='synthetic touch DOM event dispatch (not physical device)';
    if(kind==='chromium'){
      const cdp=await context.newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:1}]});
      await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y-dy,id:1}]});
      await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await cdp.detach();
      touchEvidence='Chromium CDP real touch input';
    }else{
      await page.evaluate(({x,y,dy})=>{
        const c=document.querySelector('#document-canvas');
        for(const [type,points] of [['touchstart',[{identifier:1,clientX:x,clientY:y}]],['touchmove',[{identifier:1,clientX:x,clientY:y-dy}]],['touchend',[]]]){
          const ev=new Event(type,{bubbles:true,cancelable:true});Object.defineProperties(ev,{touches:{value:points},changedTouches:{value:points}});c.dispatchEvent(ev);
        }
      },{x,y,dy});
    }
    await page.waitForFunction(old=>window.__ENGINE__.rootScroll.y>old+5,touchBefore.guestY);
    const touchAfter=await geom();contained(touchAfter);
    results.push({browser:kind,version:browser.version(),start,input,referenceOnly:{before:ref.ref.y,after:refAfter.ref.y,guest:refAfter.guestY},narrow,narrowWipe,narrowSide,touch:{method:touchEvidence,before:touchBefore.guestY,after:touchAfter.guestY}});
    console.log('COMPARISON_SCROLL_CONTAINMENT_OK',kind,browser.version(),JSON.stringify({start: start.stageSize,guest:start.viewport,narrow:narrow.stageSize,narrowSide:narrowSide.wrap,inputs:input,touch:results.at(-1).touch,referenceOnly:results.at(-1).referenceOnly}));
    await context.close();
  } finally {await browser.close();}
}
await writeFile('artifacts/comparison-scroll/geometry.json',JSON.stringify(results,null,2));
