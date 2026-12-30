// Focused integration checks for the editable mini-games.
// Call await smokeLuaMiniGames(page) after the regular Pages smoke has opened the
// playground and added both example IDs to its picker.
import assert from 'node:assert/strict';

export async function smokeLuaMiniGames(page) {
  const load = async (id,marker) => {
    await page.evaluate(id=>{document.getElementById('play-example').value=id;document.getElementById('play-load-example').click();},id);
    await page.waitForFunction(marker=>window.__ENGINE__?.ready && window.__ENGINE__.document?.getElementById(marker) && !document.getElementById('play-run').disabled,marker,{timeout:30000});
  };
  const click = async (id,button=0)=>page.evaluate(({id,button})=>{
    const e=window.__ENGINE__,box=e.document.getElementById(id)._primaryBox,rect=e.canvas.getBoundingClientRect(),dpr=e.dpr||1;
    const x=rect.left+(box.x+box.width/2-e.rootScroll.x)*rect.width*dpr/e.canvas.width,y=rect.top+(box.y+Math.min(box.height/2,16)-e.rootScroll.y)*rect.height*dpr/e.canvas.height;
    for(const [type,buttons] of [['mousedown',button===2?2:1],['mouseup',0]])e.canvas.dispatchEvent(new MouseEvent(type,{clientX:x,clientY:y,button,buttons,bubbles:true}));
  },{id,button});
  const state = id => page.evaluate(id=>({text:window.__ENGINE__.document.getElementById(id).textContent,cls:window.__ENGINE__.document.getElementById(id).getAttribute('class')}),id);
  await load('pollito','ch-player');
  await click('ch-jump');
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('ch-player').getAttribute('class').includes('air'),null,{timeout:2000});
  await page.waitForFunction(()=>parseInt(window.__ENGINE__.document.getElementById('ch-distance').textContent)>0,null,{timeout:2000});
  await click('ch-restart');
  assert.equal((await state('ch-distance')).text,'0 m');
  assert.equal((await state('ch-status')).text,'Preparado');
  assert.equal(await page.evaluate(()=>window.__ENGINE__.consoleEntries.filter(e=>e.level==='error').length),0);
  // Without jumping, the first obstacle must physically intersect the visible
  // bird when a loss occurs. A collapsed percentage width used to fake a hit.
  await click('ch-start');
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('ch-status').textContent==='Fin de partida',null,{timeout:10000});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(resolve,100)))));
  const touching=await page.evaluate(()=>{
    const d=window.__ENGINE__.document,bird=d.getElementById('ch-player')._primaryBox;
    const obstacles=Array.from({length:8},(_,i)=>d.getElementById('ch-object-'+(i+1))).filter(n=>/crate|rock/.test(n.getAttribute('class'))).map(n=>n._primaryBox);
    return {bird:{x:bird.x,y:bird.y,w:bird.width,h:bird.height},obstacles:obstacles.map(b=>({x:b.x,y:b.y,w:b.width,h:b.height})),touch:obstacles.some(b=>b.width>10&&bird.x+39>b.x&&bird.x+3<b.x+b.width&&bird.y+bird.height>b.y&&bird.y<b.y+b.height)};
  });
  assert.ok(touching.touch,JSON.stringify(touching));
  console.log('PLAYGROUND_POLLITO_COLLISION_GEOMETRY_OK');
  await click('ch-restart');
  await click('ch-start');
  // Jump early enough to land on the first crate from above; a side impact
  // remains lethal (previous check). Observe real support after landing.
  await page.waitForFunction(()=>parseInt(window.__ENGINE__.document.getElementById('ch-distance').textContent)>=18,null,{timeout:5000});
  await click('ch-jump');
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('ch-stage').getAttribute('data-support')==='crate',null,{timeout:5000});
  assert.notEqual((await state('ch-status')).text,'Fin de partida');
  assert.ok(!(await state('ch-player')).cls.includes('air'));
  console.log('PLAYGROUND_POLLITO_TOP_LANDING_OK');
  await click('ch-restart');
  await click('ch-jump');
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('ch-player').getAttribute('class').includes('air'),null,{timeout:2000});
  await click('ch-jump');
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('ch-stage').getAttribute('data-flutter')==='used',null,{timeout:2000});
  console.log('PLAYGROUND_POLLITO_FLUTTER_OK');
  await click('ch-restart');
  // Enter close to the first checkpoint using the same editable Lua chunk.
  await page.evaluate(()=>{const field=document.getElementById('play-lua');field.value+='\nstart();distance=219;header();render()';field.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('play-run').click();});
  await page.waitForFunction(()=>window.__ENGINE__?.document?.getElementById('ch-status')?.textContent==='Punto de control',null,{timeout:5000});
  assert.match((await state('ch-level')).text,/Bosque/);
  await click('ch-start');
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('ch-status').textContent==='Fin de partida',null,{timeout:10000});
  await click('ch-start');
  assert.ok(parseInt((await state('ch-distance')).text)>=220);
  assert.match((await state('ch-level')).text,/Bosque/);
  console.log('PLAYGROUND_POLLITO_CHECKPOINT_OK');
  await click('ch-restart');
  console.log('PLAYGROUND_POLLITO_OK');
  await load('buscaminas','mine-1');
  // Check actual layout: the old repeat() grid rendered as one long row in Aurora.
  const boxes=await page.evaluate(()=>Array.from({length:64},(_,i)=>{
    const box=window.__ENGINE__.document.getElementById('mine-'+(i+1))._primaryBox;
    return {x:box.x,y:box.y,w:box.width,h:box.height};
  }));
  for(let row=0;row<8;row++)for(let col=0;col<8;col++){
    const box=boxes[row*8+col];
    assert.ok(box.w>8&&box.h>8,JSON.stringify(box));
    assert.ok(Math.abs(box.y-boxes[row*8].y)<2,JSON.stringify({row,col,box}));
    assert.ok(Math.abs(box.x-boxes[col].x)<2,JSON.stringify({row,col,box}));
    if(col>0)assert.ok(box.x>=boxes[row*8+col-1].x+boxes[row*8+col-1].w-1);
    if(row>0)assert.ok(box.y>=boxes[(row-1)*8+col].y+boxes[(row-1)*8+col].h-1);
  }
  const fit=()=>page.evaluate(()=>{
    const d=window.__ENGINE__.document,b=d.getElementById('mine-board')._primaryBox;
    const size=Number(d.getElementById('mine-board').getAttribute('data-size'));
    const cells=Array.from({length:size*size},(_,i)=>d.getElementById('mine-'+(i+1))._primaryBox);
    return {board:{x:b.x,y:b.y,w:b.width,h:b.height},minX:Math.min(...cells.map(c=>c.x)),maxX:Math.max(...cells.map(c=>c.x+c.width)),minY:Math.min(...cells.map(c=>c.y)),maxY:Math.max(...cells.map(c=>c.y+c.height))};
  });
  const assertFit=async()=>{const f=await fit();assert.ok(f.minX>=f.board.x+3&&f.maxX<=f.board.x+f.board.w-3&&f.minY>=f.board.y+3&&f.maxY<=f.board.y+f.board.h-3,JSON.stringify(f));};
  await assertFit();
  const oldViewport=await page.evaluate(()=>({...window.__ENGINE__.viewport}));
  await page.evaluate(()=>window.__ENGINE__.setViewport(390,600));
  await page.waitForFunction(()=>{const d=window.__ENGINE__.document,b=d.getElementById('mine-board')._primaryBox,c=d.getElementById('mine-8')._primaryBox;return b.width<=390&&c.x+c.width<=b.x+b.width-3;},null,{timeout:5000});
  await assertFit();
  await page.evaluate(v=>window.__ENGINE__.setViewport(v.width,v.height),oldViewport);
  await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,350)));
  await assertFit();
  console.log('PLAYGROUND_BUSCAMINAS_GRID_OK');
  await click('mine-1');
  assert.ok((await state('mine-1')).cls.includes('open'));
  assert.ok(Number(await page.evaluate(()=>window.__ENGINE__.document.getElementById('mine-board').getAttribute('data-opened')))>=4,'First mine and its neighbors are safe; flood opens them');
  const closed=await page.evaluate(()=>Array.from({length:64},(_,i)=>i+1).find(i=>window.__ENGINE__.document.getElementById('mine-'+i).getAttribute('class').includes('closed')));
  assert.ok(closed,'There must be closed cells after first reveal');
  // Right click toggles a flag even while the dig mode is active.
  await click('mine-'+closed,2);
  assert.ok((await state('mine-'+closed)).cls.includes('flagged'));
  assert.equal((await state('mine-count')).text,'10');
  assert.equal(await page.evaluate(()=>window.__ENGINE__.document.getElementById('mine-board').getAttribute('data-flags')),'1');
  await click('mine-'+closed,2);
  assert.ok((await state('mine-'+closed)).cls.includes('closed'));
  assert.equal((await state('mine-count')).text,'10');
  console.log('PLAYGROUND_BUSCAMINAS_RIGHT_CLICK_OK');
  await click('mine-flag');
  await click('mine-'+closed);
  assert.ok((await state('mine-'+closed)).cls.includes('flagged'));
  assert.equal((await state('mine-count')).text,'10');
  assert.equal(await page.evaluate(()=>window.__ENGINE__.document.getElementById('mine-board').getAttribute('data-flags')),'1');
  await click('mine-'+closed);
  assert.ok((await state('mine-'+closed)).cls.includes('closed'));
  assert.equal((await state('mine-count')).text,'10');
  await click('mine-reset');
  assert.equal(await page.evaluate(()=>window.__ENGINE__.document.getElementById('mine-board').getAttribute('data-opened')),'0');
  // Reset moves focus off the previously clicked squares. The old
  // focusVisible bit must not accumulate on multiple guest DOM elements.
  const focusedCells=await page.evaluate(()=>Array.from({length:64},(_,i)=>window.__ENGINE__.document.getElementById('mine-'+(i+1))).filter(n=>n._state.focusVisible||n._state.focus).length);
  assert.equal(focusedCells,0);
  assert.equal(await page.evaluate(()=>window.__ENGINE__.document.getElementById('mine-reset')._state.focusVisible),true);
  console.log('PLAYGROUND_BUSCAMINAS_FOCUS_RESET_OK');
  assert.equal(await page.evaluate(()=>window.__ENGINE__.consoleEntries.filter(e=>e.level==='error').length),0);
  // Difficulty and victory controls are visible, while flags remain hints.
  await click('mine-large');
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('mine-board').getAttribute('data-size')==='12' && !!window.__ENGINE__.document.getElementById('mine-144')._primaryBox,null,{timeout:5000});
  await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,350)));
  await assertFit();
  assert.equal((await state('mine-count')).text,'25');
  await page.evaluate(()=>{const field=document.getElementById('play-lua');field.value='local picks={1,6,11,18,25}; local n=0; math.random=function(a,b) n=n+1; return picks[n] or a end\n'+field.value;field.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('play-run').click();});
  await page.waitForFunction(()=>window.__ENGINE__?.ready&&window.__ENGINE__.document?.getElementById('mine-board')?.getAttribute('data-size')==='8'&&!document.getElementById('play-run').disabled,null,{timeout:30000});
  await click('mine-small');
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('mine-board').getAttribute('data-size')==='6',null,{timeout:5000});
  await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,350)));
  await assertFit();
  assert.equal((await state('mine-count')).text,'5');
  await click('mine-1');
  const mineIndices=[3,10,15,22,29];
  for(const i of mineIndices)await click('mine-'+i,2);
  assert.equal(await page.evaluate(()=>window.__ENGINE__.document.getElementById('mine-board').getAttribute('data-state')),'playing');
  for(let i=1;i<=36;i++)if(!mineIndices.includes(i)&&(await state('mine-'+i)).cls.includes('closed'))await click('mine-'+i);
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('mine-board').getAttribute('data-state')==='won',null,{timeout:5000});
  assert.match((await state('mine-status')).text,/GANASTE/);
  assert.equal(await page.evaluate(()=>window.__ENGINE__.document.getElementById('mine-reset').getAttribute('data-state')),'won');
  await page.waitForFunction(()=>!!window.__ENGINE__.document.getElementById('mine-replay')._primaryBox,null,{timeout:5000});
  await click('mine-replay');
  assert.equal(await page.evaluate(()=>window.__ENGINE__.document.getElementById('mine-board').getAttribute('data-state')),'ready');
  console.log('PLAYGROUND_BUSCAMINAS_DIFFICULTY_WIN_OK');
  console.log('PLAYGROUND_BUSCAMINAS_OK');
}
