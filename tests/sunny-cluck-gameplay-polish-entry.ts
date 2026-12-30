import assert from 'node:assert/strict';
import { HTMLParser } from '../src/engine/html/parser';
import { LuaScriptRuntime } from '../src/engine/lua/runtime';
import { EngineEvent, dispatchEvent } from '../src/engine/events/events';
import { sunnyCluck } from '../scripts/pages-sunny-cluck.js';

const document = HTMLParser.parseDocument('<html><body>'+sunnyCluck.html+'</body></html>').getDocument();
const timers = new Map<number,{callback:()=>void,delay:number}>();
const errors: string[] = [];
const logs: string[] = [];
let seq = 0;
const engine:any={
  document,viewport:{width:560,height:600},currentUrl:'https://aurora.test/playground.html',
  windowEventTarget:Object.freeze({__auroraLuaWindow:true,__auroraWindowTarget:true}),
  invalidateGuard:0,invalidateScopedDom(){},invalidate(){},requestPaint(){},
  reportError(error:unknown, source:string){errors.push(source+': '+String(error));},
  log(parts:unknown[]){logs.push(parts.map(String).join(' '));},
  scheduleInterval(callback:()=>void,delay:number){const id=++seq;timers.set(id,{callback,delay});return id;},
  scheduleTimeout(callback:()=>void,delay:number){const id=++seq;timers.set(id,{callback,delay});return id;},
  clearTimer(id:number){timers.delete(id);},
};
document._engine=engine;
const runtime=await LuaScriptRuntime.create(engine);
engine.luaRuntime=runtime;
const el=(id:string)=>{const node=document.getElementById(id);assert.ok(node,id);return node;};
const state=()=>el('stage').getAttribute('data-state');
const coord=(axis:string)=>Number(el('player').getAttribute('style')?.match(new RegExp(axis+':(-?\\d+)px'))?.[1]);
const step=(n:number)=>{for(let i=0;i<n;i++)for(const timer of timers.values())timer.callback();assert.deepEqual(errors,[]);};
const ev=(id:string,type:string,extra:any={})=>dispatchEvent(el(id),new EngineEvent(type,{bubbles:true,cancelable:true,...extra}));
// Test-only Lua hook drives state boundaries without shipping debug APIs.
const hook = `
document:addEventListener("polishStage", function(ev)
  loadLevel(tonumber(ev.detail), false); setOverlay("playing"); renderScene()
end)
document:addEventListener("polishLand", function()
  local cp=LEVELS[levelIndex].checkpoint
  player.x=cp.x; player.y=plats[cp.platform].y-PLAYER_H-2
  player.vy=4; player.vx=0; player.onGround=false; player.standingPlat=nil
end)
document:addEventListener("polishDamage", function()
  player.invuln=0; damagePlayer("fall"); renderScene()
end)
`;
try {
  assert.ok(await runtime.execute(sunnyCluck.lua+hook,'lua'),errors.join('\n'));
  ev('overlay-primary','click');step(2);
  assert.match(el('status-line').textContent,/Jump, then tap again/);
  ev('btn-jump','mousedown');step(1);ev('btn-jump','mouseup');step(1);
  assert.match(el('status-line').textContent,/Flutter ready/);
  const first=coord('top');
  ev('btn-jump','mousedown');step(1);ev('btn-jump','mouseup');
  assert.match(el('status-line').textContent,/Flutter used/);
  assert.ok(coord('top')<first);
  step(40);
  assert.match(el('status-line').textContent,/Jump, then tap again/);
  for(let stage=1;stage<=4;stage++){
    ev('stage','polishStage',{detail:stage});step(1);
    assert.equal(el('checkpoint').getAttribute('data-active'),'false');
    ev('stage','polishLand');step(1);
    assert.equal(el('checkpoint').getAttribute('data-active'),'true','checkpoint stage '+stage);
    assert.match(el('status-line').textContent,/Checkpoint set/);
    const x=coord('left'),y=coord('top');
    ev('stage','polishDamage');
    assert.equal(el('hud-lives').textContent,'♥♥♡');
    assert.ok(Math.abs(coord('left')-x)<=2 && Math.abs(coord('top')-y)<=2,'safe respawn');
    step(5);
    assert.equal(el('hud-lives').textContent,'♥♥♡','safe checkpoint');
    ev('btn-restart','click');step(1);
    assert.equal(el('checkpoint').getAttribute('data-active'),'false');
    assert.equal(el('hud-lives').textContent,'♥♥♥');
  }
  assert.deepEqual(errors,[]);
  console.log('SUNNY_CLUCK_GAMEPLAY_POLISH_OK early double-jump, refill, four stage checkpoints, damage, restart');
} finally { runtime.dispose(); }
