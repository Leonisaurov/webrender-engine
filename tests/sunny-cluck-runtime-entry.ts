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
try{
  assert.ok(await runtime.execute(sunnyCluck.lua,'lua'),errors.join('\n'));
  assert.equal(state(),'title');
  assert.match(el('stage').getAttribute('style')??'',/scale\(0\.688/);
  ev('overlay-primary','click');
  assert.equal(state(),'playing');
  step(2);
  const left=coord('left'), ground=coord('top');
  ev('btn-right','mousedown');
  step(10);
  ev('btn-right','mouseup');
  assert.ok(coord('left')>left+12);
  ev('btn-jump','mousedown');ev('btn-jump','mouseup');step(4);
  assert.ok(coord('top')<ground-10);
  ev('btn-restart','click');
  step(2);
  assert.ok(coord('left')<=left+2);
  ev('stage','keydown',{key:'ArrowRight',code:'ArrowRight'});
  step(8);
  ev('stage','keyup',{key:'ArrowRight',code:'ArrowRight'});
  assert.ok(coord('left')>left+12);
  ev('btn-right','touchstart');step(6);
  ev('btn-jump','touchstart');step(4);
  ev('btn-jump','touchend');
  const afterJump=coord('left');
  step(4);
  assert.ok(coord('left')>afterJump,'releasing jump must not clear the other held touch control');
  ev('btn-right','touchend');step(2);
  assert.deepEqual(errors,[]);
  console.log('SUNNY_CLUCK_WASM_RUNTIME_OK title, resize, play, mouse, jump, restart, keyboard and simultaneous touch');
}finally{runtime.dispose();}
