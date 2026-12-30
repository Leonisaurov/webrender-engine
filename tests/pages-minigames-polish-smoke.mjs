import assert from 'node:assert/strict';
import {pollito} from '../scripts/pages-pollito.js';
import {buscaminas} from '../scripts/pages-buscaminas.js';

// Test-only appendages run inside the genuine Aurora Lua VM, using real guest DOM.
export async function smokeMiniGamesPolish(page) {
  const run=async(game,checks)=>{
    const source='<!doctype html><html><head><style>'+game.css+'</style></head><body>'+game.html+
      '<script type="text/lua">'+game.lua+'\n'+checks+'</script></body></html>';
    await page.evaluate(source=>window.__auroraRunPlayground(source),source);
    const logs=await page.evaluate(()=>window.__ENGINE__.consoleEntries.map(e=>({level:e.level,parts:e.parts})));
    assert.equal(logs.filter(e=>e.level==='error').length,0,JSON.stringify(logs));
    assert.ok(logs.some(e=>JSON.stringify(e.parts).includes('POLISH_OK')),JSON.stringify(logs));
  };
  await run(pollito,`
    start()
    tick()
    local before=distance
    pause();tick();assert(distance==before and mode=="paused")
    jump();assert(mode=="paused")
    pause();tick();assert(distance>before and mode=="playing")
    reset();start()
    distance=120;y=57;vy=-5;onGround=false;canFlutter=false
    tick()
    assert(onGround and supportKind=="platform" and y==53 and canFlutter)
    distance=141;tick()
    assert(not onGround and coyote>0)
    jump();assert(vy==13.7 and coyote==0 and canFlutter)
    jump();assert(vy==9.7 and not canFlutter)
    reset();assert(distance==0 and mode=="ready")
    print("POLISH_OK")
  `);
  await run(buscaminas,`
    -- Controlled arrangement: a revealed one next to mine 2.
    local function setup()
      reset();first=false;state="playing"
      for i,c in ipairs(cells) do c.mine=false;c.n=0 end
      for _,i in ipairs({2,17,18,19,20,21,22,23,24,25}) do cells[i].mine=true end
      for i,c in ipairs(cells) do for _,v in ipairs(around(i)) do if cells[v].mine then c.n=c.n+1 end end end
      reveal(1)
    end
    setup();local before=opened;dig(1);assert(opened==before)
    flag(2);dig(1);assert(opened>before and (state=="playing" or state=="won"))
    setup();for _,i in ipairs({2,17,18,19,20,21,22,23,24,25}) do flag(i) end
    assert(state=="playing" and flags==mines and opened==1)
    setup();flag(9);dig(1);assert(state=="lost" and node(2):getAttribute("class")=="cell blast")
    assert(node(9):getAttribute("class")=="cell wrong")
    choose("large");assert(rows==12 and #cells==144 and flags==0 and state=="ready")
    choose("small");assert(rows==6 and #cells==36)
    dig(1);assert(not cells[1].mine and opened>=4)
    for _,v in ipairs(around(1)) do assert(not cells[v].mine) end
    reset();assert(opened==0 and flags==0 and seconds==0)
    print("POLISH_OK")
  `);
  console.log('PLAYGROUND_MINIGAMES_POLISH_OK');
}
