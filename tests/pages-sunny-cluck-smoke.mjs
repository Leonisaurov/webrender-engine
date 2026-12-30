import assert from 'node:assert/strict';
export async function smokeSunnyCluck(page) {
  await page.evaluate(() => {
    document.getElementById('play-example').value='sunnyCluck';
    document.getElementById('play-load-example').click();
  });
  await page.waitForFunction(()=>window.__ENGINE__?.document?.getElementById('stage')?.getAttribute('data-state')==='title' && !document.getElementById('play-run').disabled,null,{timeout:30000});
  const canvasClick=id=>page.evaluate(id=>{
    const e=window.__ENGINE__,n=e.document.getElementById(id),box=n._primaryBox,r=e.canvas.getBoundingClientRect(),d=e.dpr||1;
    const x=r.left+(box.x+box.width/2)*r.width*d/e.canvas.width,y=r.top+(box.y+box.height/2)*r.height*d/e.canvas.height;
    for(const [type,buttons] of [['mousedown',1],['mouseup',0]])e.canvas.dispatchEvent(new MouseEvent(type,{clientX:x,clientY:y,button:0,buttons,bubbles:true}));
  },id);
  await page.evaluate(()=>window.__ENGINE__.setViewport(820,600));
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('stage').getAttribute('style')==='transform:scale(1.0000)',null,{timeout:3000});
  await canvasClick('overlay-primary');
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('stage').getAttribute('data-state')==='playing',null,{timeout:3000});
  // The render-slot wrappers must create no boxes of their own. Geometry of
  // animated nodes must still be relative to the original stage, not wrappers.
  const geometry=await page.evaluate(()=>{
    const e=window.__ENGINE__;
    e.flushLayout();
    const stage=e.document.getElementById('stage')._primaryBox;
    const positioned=['player','plat-1','plat-2','corn-1','nest'].map(id=>{
      const node=e.document.getElementById(id),b=node._primaryBox,style=node.getAttribute('style');
      return {id,x:b.x-stage.contentX,y:b.y-stage.contentY,
        intendedX:Number(style.match(/left:(-?\d+)px/)[1]),intendedY:Number(style.match(/top:(-?\d+)px/)[1])};
    });
    return {width:stage.width,height:stage.height,positioned,
      wrappers:e.document.querySelectorAll('.render-slot').map(n=>!!n._primaryBox)};
  });
  assert.equal(geometry.width,764);
  assert.equal(geometry.height,404);
  assert.ok(geometry.wrappers.length>40 && geometry.wrappers.every(box=>!box),'display:contents must not introduce layout boxes');
  for(const p of geometry.positioned){
    assert.ok(Math.abs(p.x-p.intendedX)<1 && Math.abs(p.y-p.intendedY)<1,JSON.stringify(p));
  }
  const before=await page.evaluate(()=>parseInt(window.__ENGINE__.document.getElementById('player').getAttribute('style').match(/left:(-?\d+)/)[1]));
  await page.evaluate(()=>window.__ENGINE__.canvas.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',code:'ArrowRight',bubbles:true})));
  await page.waitForFunction(before=>parseInt(window.__ENGINE__.document.getElementById('player').getAttribute('style').match(/left:(-?\d+)/)[1])>before+8,before,{timeout:3000});
  await page.evaluate(()=>window.__ENGINE__.canvas.dispatchEvent(new KeyboardEvent('keyup',{key:'ArrowRight',code:'ArrowRight',bubbles:true})));
  const grounded=await page.evaluate(()=>parseInt(window.__ENGINE__.document.getElementById('player').getAttribute('style').match(/top:(-?\d+)/)[1]));
  await canvasClick('btn-jump');
  await page.waitForFunction(grounded=>parseInt(window.__ENGINE__.document.getElementById('player').getAttribute('style').match(/top:(-?\d+)/)[1])<grounded-8,grounded,{timeout:3000});
  await canvasClick('btn-restart');
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('hud-score').textContent==='0' && parseInt(window.__ENGINE__.document.getElementById('player').getAttribute('style').match(/left:(-?\d+)/)[1])<=34,null,{timeout:3000});
  assert.equal(await page.evaluate(()=>window.__ENGINE__.consoleEntries.filter(e=>e.level==='error').length),0);
  console.log('PLAYGROUND_SUNNY_CLUCK_OK');
}
