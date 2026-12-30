import assert from 'node:assert/strict';

// Real Aurora (not the host browser DOM) renders the built-in Clavópolis and
// handles every action through the same canvas input used by a player.
export async function smokeClavopolisContracts(page, base) {
  await page.goto(base+'playground.html',{waitUntil:'domcontentloaded',timeout:30000});
  await page.waitForFunction(()=>window.__ENGINE__?.ready&&!document.getElementById('play-run').disabled,null,{timeout:30000});
  await page.evaluate(()=>{
    window.confirm=()=>true;
    document.getElementById('play-example').value='clavopolis';
    document.getElementById('play-load-example').click();
  });
  await page.waitForFunction(()=>window.__ENGINE__?.ready && window.__ENGINE__.document.getElementById('commission-title') && !document.getElementById('play-run').disabled,null,{timeout:30000});
  await page.evaluate(()=>window.__auroraSetViewport(1440,900));
  await page.waitForFunction(()=>window.__ENGINE__.viewport.width===1440&&window.__ENGINE__.viewport.height===900,null,{timeout:10000});
  const body=await page.evaluate(()=>document.getElementById('play-lua').value);
  const random='local originalRandom=math.random\nmath.random=function(a,b) if a==1 and b==100 then return 1 end return originalRandom(a,b) end\n';
  const source=async text=>{
    await page.evaluate(text=>{
      const field=document.getElementById('play-lua');
      field.value=text;
      field.dispatchEvent(new Event('input',{bubbles:true}));
      document.getElementById('play-run').click();
    },text);
    await page.waitForFunction(()=>window.__ENGINE__?.ready && !document.getElementById('play-run').disabled && window.__ENGINE__.document.getElementById('strike')?.getAttribute('data-swing')==='idle',null,{timeout:30000});
  };
  const seed=async record=>source('window.localStorage:setItem("aurora-clavopolis-v3",'+JSON.stringify(record)+')\n'+random+body);
  const stat=async id=>page.evaluate(id=>window.__ENGINE__.document.getElementById(id).textContent,id);
  const attr=async (id,name)=>page.evaluate(({id,name})=>window.__ENGINE__.document.getElementById(id).getAttribute(name),{id,name});
  const number=async id=>Number((await stat(id)).split(' ')[0]);
  const click=async id=>{
    await page.evaluate(id=>{
      const e=window.__ENGINE__,button=e.document.getElementById(id);
      e.scrollElementIntoView(button,{block:'center',inline:'nearest',behavior:'instant'});
    },id);
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const point=await page.evaluate(id=>{
      const e=window.__ENGINE__,button=e.document.getElementById(id),b=button._primaryBox,r=e.canvas.getBoundingClientRect(),dpr=e.dpr||1;
      const sx=b.x+b.width/2-e.rootScroll.x,sy=b.y+Math.min(b.height/2,18)-e.rootScroll.y;
      if(sx<0||sy<0||sx>=e.viewport.width||sy>=e.viewport.height)throw Error('offscreen '+id+' '+sx+','+sy);
      const x=r.left+sx*r.width*dpr/e.canvas.width,y=r.top+sy*r.height*dpr/e.canvas.height;
      for(const [type,buttons] of [['mousedown',1],['mouseup',0]])e.canvas.dispatchEvent(new MouseEvent(type,{clientX:x,clientY:y,button:0,buttons,bubbles:true}));
      return {x,y};
    },id);
    assert.ok(Number.isFinite(point.x)&&Number.isFinite(point.y));
  };
  const swing=async()=>{
    await page.waitForFunction(()=>Number(window.__ENGINE__.document.getElementById('stamina-label').textContent.split(' / ')[0])>=9,null,{timeout:10000});
    // Wait until the accepted stroke's Lua timer finishes the entire board feed.
    await click('strike');
    await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('strike').getAttribute('data-swing')==='idle',null,{timeout:5000});
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  };
  // A pre-commission v3 save upgrades without treating past work as a new order.
  // Fast hammer + deterministic criticals make genuinely driving nails practical in CI.
  await seed('50,100,0,30,0,0,20,30,0,550,0,0,0,3,10,0,10,20,10');
  assert.equal(await stat('commission-count'),'0 entregados');
  assert.equal(await stat('commission-title'),'Ningún encargo activo');
  assert.equal(await number('stock'),50);
  assert.equal(await attr('commission-auto','aria-disabled'),'true');
  await click('commission-auto');
  assert.equal(await stat('commission-title'),'Ningún encargo activo');
  await click('commission-manual');
  assert.equal(await stat('commission-progress'),'0 / 6');
  assert.equal(await attr('commission-claim','aria-disabled'),'true');
  await click('commission-claim');
  assert.equal(await number('stock'),50);
  await swing();
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('commission-progress').textContent==='1 / 6',null,{timeout:5000});
  // The same order restores when the editor reruns the real engine.
  await source(random+body);
  assert.equal(await stat('commission-progress'),'1 / 6');
  assert.equal(await attr('commission-manual','aria-pressed'),'true');
  for(let i=0;i<5;i++)await swing();
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('commission-progress').textContent==='6 / 6',null,{timeout:5000});
  assert.equal(await attr('commission-claim','aria-disabled'),'false');
  assert.equal(await attr('commission-cancel','aria-disabled'),'true');
  const beforeClaim=await number('stock'), lifetime=await number('lifetime');
  await click('commission-claim');
  assert.equal(await number('stock'),beforeClaim+2);
  assert.equal(await number('lifetime'),lifetime,'claim must not create fake production');
  assert.equal(await stat('commission-count'),'1 entregados');
  assert.match(await stat('commission-manual-info'),/9 clavos a mano · N\.2/);
  await click('commission-claim');
  assert.equal(await number('stock'),beforeClaim+2,'duplicate claims must not pay again');
  await source(random+body);
  assert.equal(await stat('commission-count'),'1 entregados');
  assert.match(await stat('commission-manual-info'),/N\.2/);
  // A board order counts finished planks, NOT the nails that go into them.
  await click('commission-board');
  assert.equal(await stat('commission-progress'),'0 / 2');
  await swing();await swing();
  assert.equal(await stat('commission-progress'),'0 / 2');
  await swing();
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('commission-progress').textContent==='1 / 2',null,{timeout:5000});
  const beforeCancel=await number('stock');
  const beforeCancelLifetime=await number('lifetime');
  await click('commission-cancel');
  assert.equal(await stat('commission-title'),'Ningún encargo activo');
  assert.equal(await stat('commission-count'),'1 entregados');
  assert.equal(await number('stock'),beforeCancel);
  assert.equal(await number('lifetime'),beforeCancelLifetime);
  await click('commission-board');
  assert.equal(await stat('commission-progress'),'0 / 2');
  // The industrial order counts only passive output. Five trained workers
  // each finish one nail per second; a manual nail must not contribute.
  await seed('100,200,0,30,5,0,20,30,0,550,20,0,0,3,10,0,10,20,10');
  assert.equal(await attr('commission-auto','aria-disabled'),'false');
  await click('commission-auto');
  await swing();
  const passiveProgress=await number('commission-progress');
  assert.equal(passiveProgress%5,0,'manual stroke leaked into automatic commission');
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('commission-progress').textContent==='15 / 15',null,{timeout:12000});
  assert.equal(await attr('commission-claim','aria-disabled'),'false');
  await click('commission-claim');
  assert.equal(await stat('commission-count'),'1 entregados');
  assert.match(await stat('commission-auto-info'),/25 clavos automáticos · N\.2/);
  // setViewport invalidates style/layout and schedules painting; the viewport
  // dimensions change synchronously, before old desktop _primaryBox values
  // have been replaced. Let the scheduled frame run, then force the same
  // engine layout flush used by computed geometry diagnostics before reading.
  await page.evaluate(()=>window.__auroraSetViewport(390,844));
  await page.waitForFunction(()=>window.__ENGINE__.viewport.width===390&&window.__ENGINE__.viewport.height===844,null,{timeout:10000});
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const boxes=await page.evaluate(()=>{
    const e=window.__ENGINE__, ids=['commission-manual','commission-board','commission-auto'];
    e.flushLayout();
    return ids.map(id=>{
      const b=e.document.getElementById(id)._primaryBox;
      return {x:b.x,width:b.width,y:b.y,height:b.height};
    });
  });
  for(const b of boxes)assert.ok(b.width>40&&b.height>15&&b.x>=-1&&b.x+b.width<=391,JSON.stringify(boxes));
  // The <=420px rule stacks the three options vertically, not merely inside
  // the bounds: stale desktop geometry or real overlap must fail here.
  for(let i=1;i<boxes.length;i++){
    assert.ok(Math.abs(boxes[i].x-boxes[0].x)<=1,JSON.stringify(boxes));
    assert.ok(boxes[i].y>=boxes[i-1].y+boxes[i-1].height-1,JSON.stringify(boxes));
  }
  assert.equal(await page.evaluate(()=>window.__ENGINE__.consoleEntries.filter(e=>e.level==='error').length),0);
  assert.equal(await page.evaluate(()=>window.__ENGINE__.pageScripting.javascript),false);
  assert.equal(await page.evaluate(()=>!!window.__ENGINE__.luaRuntime),true);
  console.log('PLAYGROUND_CLAVOPOLIS_CONTRACTS_OK');
}
