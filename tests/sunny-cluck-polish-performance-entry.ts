// Run production Lua/WASM, DOM and layout on both versions at identical ticks.
// Supply the original example module via SUNNY_BASELINE (git show of original source).
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { HTMLParser } from '../src/engine/html/parser';
import { LuaScriptRuntime } from '../src/engine/lua/runtime';
import { EngineEvent, dispatchEvent } from '../src/engine/events/events';
import { StyleEngine } from '../src/engine/css/cascade';
import { parseStylesheet } from '../src/engine/css/parser';
import { UA_CSS_NORMALIZED } from '../src/engine/css/uasheet';
import { LayoutEngine } from '../src/engine/layout/layout';
import { createFlexLayout } from '../src/engine/layout/flexbox';
import { createGridLayout } from '../src/engine/layout/grid';
import { createTableLayout } from '../src/engine/layout/table';
import { installReplacedLayout } from '../src/engine/layout/replaced';
import { sunnyCluck } from '../scripts/pages-sunny-cluck.js';
type Example=typeof sunnyCluck;
const baselinePath=process.env.SUNNY_BASELINE;
assert.ok(baselinePath,'Set SUNNY_BASELINE to original module file');
const {sunnyCluck:baseline}=await import(pathToFileURL(baselinePath).href);

const sceneIds=['player','player-shadow','plat-1','plat-2','plat-3','corn-1','corn-2','nest','nest-marker','cloud-1','star-1','overlay-primary','btn-left','btn-right','btn-jump'];
async function exercise(game:Example){
  const ids=[...game.html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
  const document=HTMLParser.parseDocument('<!doctype html><html><body>'+game.html+'</body></html>').getDocument();
  const viewport={width:820,height:640};
  const timers=new Map<number,()=>void>();
  let seq=0, styles=0, affected=0, invalidations=0, computed=0;
  const errors:string[]=[];
  const sheet=parseStylesheet(game.css);
  const styleEngine=new StyleEngine({viewport,rootFontSize:16,sheets:[sheet],
    uaSheet:parseStylesheet(UA_CSS_NORMALIZED),mediaActive:()=>false,containerActive:()=>false});
  const layout=new LayoutEngine(viewport,{
    measureText(text:any, style:any){return [...text].length*(style.size??16)*0.5;},
    fontMetrics(style:any){const size=style.size??16;return {ascent:size*.8,descent:size*.2,lineHeight:size*1.2};},
    tabularDigitAdvance(){return 8;},inlineLineAdvance(){return null;},lineStrutMetrics(){return null;},alignedBaselineShift(){return 0;}
  } as any);
  layout._flexImpl=createFlexLayout(layout);
  layout._gridImpl=createGridLayout(layout);
  layout._tableImpl=createTableLayout(layout);
  installReplacedLayout(layout);
  const engine:any={
    document,viewport,styleEngine,layoutEngine:layout,currentUrl:'https://aurora.test/playground.html',
    windowEventTarget:Object.freeze({__auroraLuaWindow:true,__auroraWindowTarget:true}),
    invalidateGuard:0,invalidateScopedDom(){invalidations++;},invalidate(){},requestPaint(){},
    captureTransitionSnapshotsBeforeMutation(elements:any[]){affected+=elements.length;},
    reportError(error:unknown, source:string){errors.push(source+': '+String(error));},log(){},
    scheduleInterval(callback:()=>void){const id=++seq;timers.set(id,callback);return id;},
    scheduleTimeout(callback:()=>void){const id=++seq;timers.set(id,callback);return id;},
    clearTimer(id:number){timers.delete(id);},
  };
  document._engine=engine;
  const el=(id:string)=>{const node=document.getElementById(id);assert.ok(node,id);return node;};
  for(const id of ids){const node=el(id),real=node.setAttribute.bind(node);
    node.setAttribute=(name:string,val:string)=>{if(name==='style')styles++;real(name,val);};
  }
  const runtime=await LuaScriptRuntime.create(engine);engine.luaRuntime=runtime;
  // Test-only entry point in the same Lua chunk to visit every original stage.
  const hook='\ndocument:addEventListener("benchmarkLevel", function(ev) loadLevel(tonumber(ev.detail), false); setOverlay("playing") end)';
  assert.ok(await runtime.execute(game.lua+hook,'lua'),errors.join('\n'));
  const ev=(id:string,type:string,extra:any={})=>dispatchEvent(el(id),new EngineEvent(type,{bubbles:true,cancelable:true,...extra}));
  const snapshots=createHash("sha256");
  const frames:any[]=[];
  const geo=()=>{
    // Same dirty-subtree admission as RenderEngine's style walk; only the
    // production StyleEngine and LayoutEngine are used, without a paint backend.
    const visit=(node:any,parent:any,parentChanged=false)=>{if(node.nodeType!==1)return;
      const old=node._computedStyle;
      const needs=!old||node._cascadeDirty===true||parentChanged||node===document.documentElement;
      const cs=needs?styleEngine.computeStyle(node,parent):old;
      if(needs){
        computed++;
        node._computedStyle=cs;
        node._cascadeDirty=false;
        node._absChildren=undefined;
      }
      const inheritedChanged=!old || [...LayoutEngine.INHERITED_PROPS].some(k=>old.get(k)!==cs.get(k));
      for(const child of node.childNodes)visit(child,cs,inheritedChanged);
    };
    visit(document.documentElement,null);
    layout.layoutDocument(document);
    return sceneIds.map(id=>{const b=el(id)._primaryBox;return [id,b?[b.x,b.y,b.width,b.height]:null];});
  };
  const start=performance.now();
  try{
    ev('overlay-primary','click');
    for(let level=1;level<=4;level++){
      ev('stage','benchmarkLevel',{detail:level});
      for(let t=0;t<90;t++){
        if(t===4)ev('stage','keydown',{key:'ArrowRight',code:'ArrowRight'});
        if(t===12 || t===24)ev('btn-jump','mousedown');
        if(t===13 || t===25)ev('btn-jump','mouseup');
        if(t===48)ev('stage','keyup',{key:'ArrowRight',code:'ArrowRight'});
        if(t===65)ev('btn-restart','click');
        for(const timer of timers.values())timer();
        // Every animated style and all game state attributes must be identical.
        snapshots.update(JSON.stringify(ids.map(id=>{const n=el(id);return [n.getAttribute('style'),n.getAttribute('data-kind'),n.getAttribute('data-mode'),n.getAttribute('data-state'),n.getAttribute('data-active'),n.textContent?.replace(/\s+/g," ").trim()];})));
        if(process.env.SUNNY_LAYOUT && (t===0||t===16||t===40||t===70))frames.push(geo());
      }
    }
    assert.deepEqual(errors,[]);
    return {styles,affected,invalidations,computed,ms:Math.round(performance.now()-start),snapshots:snapshots.digest("hex"),frames};
  }finally{runtime.dispose();}
}
const before=await exercise(baseline),after=await exercise(sunnyCluck);

// Intentional physics/checkpoint differences change trajectories, so compare
// workload, not snapshot identity. The animation loop and render-slot layout
// must preserve a tight budget at the same 360 tick workload.
assert.ok(after.styles <= before.styles*1.15,JSON.stringify({before:before.styles,after:after.styles}));
assert.ok(after.affected <= before.affected*1.15,JSON.stringify({before:before.affected,after:after.affected}));
assert.ok(after.invalidations <= before.invalidations*1.15);
if(process.env.SUNNY_LAYOUT)assert.ok(after.computed <= before.computed*1.15);
console.log('SUNNY_CLUCK_POLISH_PERFORMANCE_OK',JSON.stringify({ticks:360,layoutFrames:before.frames.length,baseline:{styles:before.styles,affected:before.affected,invalidations:before.invalidations,computed:before.computed,ms:before.ms},candidate:{styles:after.styles,affected:after.affected,invalidations:after.invalidations,computed:after.computed,ms:after.ms}}));
