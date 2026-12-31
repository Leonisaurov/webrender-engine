import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1024, height: 768 }, deviceScaleFactor: 1 });
try {
  await page.goto(`${base}/?vw=1024&vh=768`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  let trustedInputFailure = null;
  let inputDiagnostic = null;
  let inputContext = null;
  if (process.env.JS1D_SKIP_INTERACTION !== '1') {
  const guestInputPosition = await page.evaluate(() => {
    const rect = window.__ENGINE__.canvas.getBoundingClientRect();
    return { left: 32 - rect.left, top: 140 - rect.top };
  });
  await page.evaluate(({ left, top }) => window.__ENGINE__.scriptRuntime.evalScript(`(() => {
    const button=document.createElement('button'); button.id='js1d-input-button'; button.textContent='JS1D_INPUT_READY';
    button.style.cssText='position:fixed;left:${left}px;top:${top}px;width:120px;height:40px;z-index:9999';
    document.body.appendChild(button); globalThis.__js1dButton=button;globalThis.__js1dOrder=[]; globalThis.__js1dResult='pending';
    button.addEventListener('pointerdown',()=>{globalThis.__js1dPointerSeen=true;button.classList.add('trusted-hit');globalThis.__js1dClassMutationSeen=button.classList.contains('trusted-hit'); Promise.resolve().then(()=>__js1dOrder.push('promise'));
      queueMicrotask(()=>__js1dOrder.push('microtask')); setTimeout(()=>{__js1dResult=JSON.stringify({className:button.className,order:__js1dOrder});},0);
      throw new Error('JS1D expected callback diagnostic');},{once:true});
  })()`), guestInputPosition);
  assert.equal(await page.evaluate(() => window.__ENGINE__.scriptRuntime.evalScript('globalThis.__js1dResult')), 'pending',
    'the guest listener must remain idle before trusted input');
  inputContext = await page.evaluate(() => {
    const e=window.__ENGINE__;
    e.flushLayout();
    const rect=e.canvas.getBoundingClientRect();
    globalThis.__js1dHostInputEvents=[];
    for(const type of ['pointerdown','pointerup','mousedown','mouseup']) e.canvas.addEventListener(type,event=>globalThis.__js1dHostInputEvents.push({type,isTrusted:event.isTrusted,x:event.clientX,y:event.clientY}),{once:true});
    const target=e.document.getElementById('js1d-input-button'),box=target?._primaryBox;
    if(!box) throw new Error('JS1D input target has no production layout box');
    const scroll=e.rootScroll,docX=box.x+box.width/2,docY=box.y+Math.min(box.height/2,20);
    const clientX=docX-scroll.x,clientY=docY-scroll.y;
    const hit=e.input.hit({clientX,clientY,docX,docY});
    return {point:{x:rect.left+clientX*rect.width/e.viewport.width,y:rect.top+clientY*rect.height/e.viewport.height},enginePoint:{clientX,clientY,docX,docY},targetBox:{x:box.x,y:box.y,width:box.width,height:box.height},canvas:{left:rect.left,top:rect.top,width:rect.width,height:rect.height,backingWidth:e.canvas.width,backingHeight:e.canvas.height},viewport:e.viewport,hit:hit?.element?.id??null};
  });
  const point = inputContext.point;
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
  let lifecycle = 'pending';
  for (let attempt = 0; attempt < 40 && lifecycle === 'pending'; attempt++) {
    await page.waitForTimeout(25);
    lifecycle = await page.evaluate(() => window.__ENGINE__.scriptRuntime.evalScript('globalThis.__js1dResult'));
  }
  inputDiagnostic = await page.evaluate(() => JSON.stringify({ seen: window.__ENGINE__.scriptRuntime.evalScript('globalThis.__js1dPointerSeen===true'), classMutation: window.__ENGINE__.scriptRuntime.evalScript('globalThis.__js1dClassMutationSeen===true'), className: window.__ENGINE__.scriptRuntime.evalScript('globalThis.__js1dButton?.className ?? null'), hostEvents: globalThis.__js1dHostInputEvents }));
  trustedInputFailure = lifecycle === 'pending' || inputContext.hit !== 'js1d-input-button'
    ? `trusted host input should hit and reach the guest listener and timer; input=${inputDiagnostic}; geometry=${JSON.stringify(inputContext)}` : null;
  if (!trustedInputFailure) assert.deepEqual(JSON.parse(lifecycle), { className: 'trusted-hit', order: ['promise', 'microtask'] });
  }
  const skipSharedAssertions = process.env.JS1D_SKIP_SHARED_ASSERTIONS === '1';
  const measured = await page.evaluate((skipAssertions) => {
    const runtime = window.__ENGINE__.scriptRuntime;
    const semanticsRaw = skipAssertions ? null : runtime.evalScript(`(() => {
      const el=document.createElement('div'); document.body.appendChild(el); el.classList.value='seed';
      const list=el.classList, same=list===el.classList; list.add('one','two');
      const before=[list.value,list[1],list.item(2),[...list].join(','),Object.prototype.toString.call(list)];
      const seen=[]; list.forEach((token,index,owner)=>seen.push([token,index,owner===list]));
      const replaced=list.replace('two','three'), toggled=list.toggle('one',false);
      el.setAttribute('class','external'); const live=list.value; el.remove();
      return JSON.stringify({same,before,seen,replaced,toggled,live});
    })()`);
    let semantics = null, semanticsFailure = null;
    if (!skipAssertions) {
      try {
        if (typeof semanticsRaw !== 'string') throw new Error(`guest semantic probe returned ${String(semanticsRaw)}`);
        semantics = JSON.parse(semanticsRaw);
      } catch (error) { semanticsFailure = String(error?.stack ?? error); }
    }
    const samples=[];
    for(let batch=0;batch<9;batch++){
      const start=performance.now();
      const ok=runtime.evalScript(`(() => {
        const el=document.createElement('div'); document.body.appendChild(el); const list=el.classList;
        for(let i=0;i<80;i++)list.toggle('js1d-bench',Boolean(i&1));
        el.getBoundingClientRect();
        el.remove(); return true;
      })()`);
      if(ok!==true) throw new Error('guest benchmark batch did not complete');
      samples.push(performance.now()-start);
    }
    return { semantics, semanticsFailure, samples, engineReady: window.__ENGINE__.ready, wasmPath: '/engine-wasm/quickjs.wasm' };
  }, skipSharedAssertions);
  const sharedAssertionsPassed = !skipSharedAssertions && !measured.semanticsFailure &&
    measured.semantics?.same === true &&
    JSON.stringify(measured.semantics.before) === JSON.stringify(['seed one two', 'one', 'two', 'seed,one,two', '[object DOMTokenList]']) &&
    measured.semantics.seen.every((row) => row[2]) && measured.semantics.replaced === true &&
    measured.semantics.toggled === false && measured.semantics.live === 'external';
  const sorted = [...measured.samples].sort((a, b) => a - b);
  const summary = { schemaVersion: 1, sourceSha: process.env.JS1D_SOURCE_SHA ?? 'unrecorded', runtimeLayer: 'production RenderEngine + configured QuickJS WASM page guest',
    wasmSha256: process.env.JS1D_WASM_SHA256 ?? 'unrecorded', viewport: [1024, 768], dpr: 1,
    iterationsPerSample: 80, samples: measured.samples, p50Ms: sorted[4], p95Ms: sorted[8], coldSampleMs: measured.samples[0],
    sharedAssertions: skipSharedAssertions ? { status: 'not-run-baseline' } : { status: sharedAssertionsPassed ? 'passed' : 'failed', raw: measured.semantics, diagnostic: measured.semanticsFailure },
    trustedInput: process.env.JS1D_SKIP_INTERACTION === '1' ? { status: 'not-run-baseline' } : { status: trustedInputFailure ? 'failed' : 'passed', failure: trustedInputFailure, diagnostic: inputDiagnostic, geometry: inputContext } };
  const output = process.env.JS1D_BENCHMARK_OUTPUT ?? 'artifacts/js-fidelity/js1d/web-production-benchmark.json';
  mkdirSync(output.slice(0, output.lastIndexOf('/')), { recursive: true });
  writeFileSync(output, JSON.stringify(summary, null, 2) + '\n');
  console.log(`JS1D_WEB_PRODUCTION_RESULT sharedAssertions=${process.env.JS1D_SKIP_SHARED_ASSERTIONS === '1' ? 'skipped-baseline' : sharedAssertionsPassed ? 'passed' : 'failed'} trustedInput=${process.env.JS1D_SKIP_INTERACTION === '1' ? 'skipped-baseline' : trustedInputFailure ? 'failed' : 'passed'} benchmarkSamples=${measured.samples.length} p50Ms=${summary.p50Ms.toFixed(3)} p95Ms=${summary.p95Ms.toFixed(3)}`);
  if (!measured.engineReady) assert.fail('production RenderEngine did not become ready');
  if (!skipSharedAssertions && !sharedAssertionsPassed) assert.fail(`shared DOMTokenList guest assertions failed: ${JSON.stringify({ raw: measured.semantics, diagnostic: measured.semanticsFailure })}`);
  if (trustedInputFailure) assert.fail(trustedInputFailure);
} finally {
  await browser.close();
}
