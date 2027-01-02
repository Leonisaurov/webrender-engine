import pw from './cdp.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const out = process.env.BENCH_OUT || 'artifacts/web-wasm-runtime-only';
mkdirSync(out, { recursive: true });
const jsWork = [
  '(()=>{let s=0; for(let i=1;i<=50000;i++) s+=i; if(s!==1250025000) throw Error("numeric"); return "ok"})()',
  '(()=>{const t=[]; for(let i=0;i<5000;i++) t.push("aurora/"); if(t.join("").length!==35000) throw Error("strings"); return "ok"})()',
  '(()=>{const t=[]; let s=0; for(let i=1;i<=12000;i++){t.push({v:i});s+=t[i-1].v} if(s!==72006000) throw Error("objects"); return "ok"})()',
  '(()=>{let s=0; for(let i=1;i<=25000;i++) s+=i%97; if(s!==1199148) throw Error("modulo"); return "ok"})()',
  '(()=>{const t=[]; for(let i=0;i<4000;i++) t.push("x".repeat(32)); if(t.join("").length!==128000) throw Error("allocations"); return "ok"})()',
  '(()=>{globalThis.bench_f=(a)=>a+1; let s=0; for(let i=0;i<5000;i++) s+=bench_f(i); if(s!==12502500) throw Error("calls"); return "ok"})()',
];
const luaWork = [
  'local s=0; for i=1,50000 do s=s+i end; assert(s==1250025000)',
  'local t={}; for i=1,5000 do t[i]="aurora/" end; assert(#table.concat(t)==35000)',
  'local t={}; local s=0; for i=1,12000 do t[i]={v=i}; s=s+t[i].v end; assert(s==72006000)',
  'local s=0; for i=1,25000 do s=s+(i%97) end; assert(s==1199148)',
  'local t={}; for i=1,4000 do t[i]=string.rep("x",32) end; assert(#table.concat(t)==128000)',
  'function bench_f(a) return a+1 end; local s=0; for i=0,4999 do s=s+bench_f(i) end; assert(s==12502500)',
];
const median = a => { const s=[...a].sort((x,y)=>x-y), m=Math.floor(s.length/2); return s.length%2?s[m]:(s[m-1]+s[m])/2; };
const p95 = a => [...a].sort((x,y)=>x-y)[Math.ceil(a.length*.95)-1];
const browser = await pw.chromium.launch();
const raw = { schema:'aurora-runtime-only-v1', platform:'actual Aurora browser production path; QuickJS-WASM and Lua C/WASM guest runtimes', host:'Chromium is only the page host; benchmark code is evaluated by Aurora guest runtimes', viewport:{width:1280,height:720}, coldPairs:10, warmRounds:20, warmups:3, workloads:['numeric loop','string concatenation','table/object allocation','modulo loop','string allocations','repeated function calls'], cold:[], warm:[], memory:[] };
let jsPage, luaPage;
try {
  const userAgentPage = await browser.newPage({ viewport:raw.viewport });
  await userAgentPage.goto(base, { waitUntil:'domcontentloaded', timeout:60000 });
  await userAgentPage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout:60000 });
  raw.browser = await userAgentPage.evaluate(() => navigator.userAgent);
  await userAgentPage.close();

  async function coldOne(language, pair, record=true) {
    const page = await browser.newPage({ viewport:raw.viewport });
    try {
      await page.goto(base, { waitUntil:'domcontentloaded', timeout:60000 });
      await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout:60000 });
      const result = await page.evaluate(async language => {
        const engine=window.__ENGINE__;
        const alreadyCreated=language==='QuickJS-WASM' ? !!engine.scriptRuntime : !!engine.luaRuntime;
        if(alreadyCreated) return { ms:null, alreadyCreated:true };
        const start=performance.now();
        if(language==='QuickJS-WASM') {
          const runtime=await engine.ensureScriptRuntime();
          if(!runtime || runtime.evalScript('globalThis.runtimeBenchReady=true; "ok"')!=='ok') throw Error('QuickJS bootstrap failed');
        } else {
          if(!await engine.runLuaScript('assert(_VERSION == "Lua 5.4")', 'runtime-benchmark-bootstrap.lua')) throw Error('Lua bootstrap failed');
        }
        return { ms:performance.now()-start };
      }, language);
      if(record) raw.cold.push({ pair, language, ms:result.ms, alreadyCreated:result.alreadyCreated });
      return page;
    } catch (error) { await page.close(); throw error; }
  }
  for(let pair=1;pair<=raw.coldPairs;pair++) {
    const order=pair%2 ? ['QuickJS-WASM','Lua 5.4.9 C/WASM'] : ['Lua 5.4.9 C/WASM','QuickJS-WASM'];
    for(const language of order) {
      const page=await coldOne(language,pair);
      if(language==='QuickJS-WASM') jsPage=page; else luaPage=page;
    }
    // Close each pair after measuring so browser memory from earlier pairs cannot accumulate.
    await jsPage.close(); await luaPage.close(); jsPage=null; luaPage=null;
  }

  jsPage=await coldOne('QuickJS-WASM',11,false); luaPage=await coldOne('Lua 5.4.9 C/WASM',11,false);
  const runWarm = async (page, language, mode, round=0) => page.evaluate(async ({language,jsWork,luaWork,mode,round}) => {
    const e=window.__ENGINE__, run=language==='QuickJS-WASM'
      ? source => e.scriptRuntime.evalScript(source,'runtime-benchmark.js')==='ok'
      : source => e.luaRuntime.execute(source,'runtime-benchmark.lua');
    const scripts=language==='QuickJS-WASM'?jsWork:luaWork;
    if(mode==='warmup') {
      for(let w=0;w<3;w++) for(let i=0;i<scripts.length;i++) {
        if(!await run(scripts[i])) throw Error(language+' warm-up failed at workload '+i+': '+scripts[i]);
      }
      return null;
    }
    const start=performance.now();
    for(let j=0;j<scripts.length;j++) {
      const index=(round+j)%scripts.length;
      if(!await run(scripts[index])) throw Error(language+' measured workload failed at round '+round+', workload '+index+': '+scripts[index]);
    }
    const sample=performance.now()-start;
    let bytes=null;
    if(language==='QuickJS-WASM') {
      const stats=e.scriptRuntime.vm?.computeMemoryUsage?.();
      bytes=stats?.malloc_size ?? stats?.mallocSize ?? null;
    } else {
      const runtime=e.luaRuntime, module=runtime?.module, state=runtime?.state;
      if(module && state) bytes=12*1024*1024-module._aurora_lua_memory_remaining(state);
    }
    return {sample,bytes};
  },{language,jsWork,luaWork,mode,round});
  await runWarm(jsPage,'QuickJS-WASM','warmup');
  await runWarm(luaPage,'Lua 5.4.9 C/WASM','warmup');
  const jsSamples=[], luaSamples=[]; let jsBytes=null,luaBytes=null;
  for(let round=0;round<20;round++) {
    const order=round%2 ? ['Lua 5.4.9 C/WASM','QuickJS-WASM'] : ['QuickJS-WASM','Lua 5.4.9 C/WASM'];
    for(const language of order) {
      const result=await runWarm(language==='QuickJS-WASM'?jsPage:luaPage,language,'measure',round);
      if(language==='QuickJS-WASM') { jsSamples.push(result.sample); jsBytes=result.bytes; }
      else { luaSamples.push(result.sample); luaBytes=result.bytes; }
    }
  }
  const js={samples:jsSamples,bytes:jsBytes}, lua={samples:luaSamples,bytes:luaBytes};
  raw.warm=[{language:'QuickJS-WASM',samples:js.samples},{language:'Lua 5.4.9 C/WASM',samples:lua.samples}];
  raw.memory=[{language:'QuickJS-WASM',runtimeAllocatorBytes:js.bytes},{language:'Lua 5.4.9 C/WASM',runtimeAllocatorBytes:lua.bytes}];
  raw.summary={};
  for(const entry of raw.warm) raw.summary[entry.language]={warmSixWorkloadsMedianMs:median(entry.samples),warmSixWorkloadsP95Ms:p95(entry.samples)};
  for(const language of ['QuickJS-WASM','Lua 5.4.9 C/WASM']) {
    const values=raw.cold.filter(x=>x.language===language&&x.ms!==null).map(x=>x.ms);
    raw.summary[language].coldCreateBootstrapMedianMs=values.length?median(values):null;
    raw.summary[language].coldCreateBootstrapP95Ms=values.length?p95(values):null;
    if(!values.length) raw.summary[language].coldCreateBootstrapNARationale='Runtime already existed before the timed call on every production page.';
  }
  writeFileSync(join(out,'raw-samples.json'),JSON.stringify(raw,null,2)+'\n');
  console.log(JSON.stringify(raw.summary,null,2));
} finally {
  if(jsPage) await jsPage.close(); if(luaPage) await luaPage.close(); await browser.close();
}
