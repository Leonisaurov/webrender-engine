import pw from './cdp.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const fixturePath = 'public/target/media-test/transport-binary.bin';
const expected = await readFile(fixturePath);
const mseFixture = JSON.parse((await readFile('public/target/media-test/mse-fixture.js', 'utf8')).match(/^var streamFixture=(.*);$/m)[1]);
const browser = await pw.chromium.launch({ args: ['--no-proxy-server'] });
let page;
const results = [];
const check = (name, condition, detail) => {
  results.push({ name, pass: !!condition, detail });
  assert.ok(condition, `${name}: ${JSON.stringify(detail)}`);
};
try {
  const http = Buffer.from(await (await fetch(`${base}/target/media-test/transport-binary.bin`)).arrayBuffer());
  check('HTTP fixture preserves exact binary bytes', http.equals(expected), { length: http.length, expected: expected.length });
  page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/?doc=${encodeURIComponent('/target/media-test/index.html')}&vw=600&vh=480`);
  await page.waitForFunction(() => window.__ENGINE__?.ready, null, { timeout: 20000 });
  const guest = code => page.evaluate(code => window.__ENGINE__.scriptRuntime.evalScript(code), code);
  const poll = async () => {
    for (let i = 0; i < 300; i++) {
      const value = await guest('globalThis.__binaryTransportResult ?? null');
      if (value) return value;
      await page.waitForTimeout(25);
    }
    throw new Error('QuickJS binary transport did not finish');
  };
  await guest(`globalThis.__binaryTransportResult=null; (async()=>{
    const response=await fetch('/target/media-test/transport-binary.bin');
    const copy=response.clone();
    const first=new Uint8Array(await response.arrayBuffer());
    const second=new Uint8Array(await copy.arrayBuffer());
    let repeated=''; try{await response.arrayBuffer()}catch(e){repeated=e.name}
    let cloneUsed=''; try{response.clone()}catch(e){cloneUsed=e.name}
    const xhr=await new Promise((resolve,reject)=>{const x=new XMLHttpRequest();x.open('GET','/target/media-test/transport-binary.bin');x.responseType='arraybuffer';x.onload=()=>resolve({status:x.status,text:x.responseText,bytes:Array.from(new Uint8Array(x.response))});x.onerror=()=>reject(new Error('XHR failed'));x.send()});
    const text=await (await fetch('/target/media-test/transport-binary.bin')).text();
    const json=await (await fetch('/target/media-test/transport-json.json')).json();
    let tooLarge='';try{await (await fetch('/target/media-test/transport-too-large.bin')).arrayBuffer()}catch(e){tooLarge=e.name+':'+e.message}
    globalThis.__binaryTransportResult={bytes:Array.from(first),clone:Array.from(second),bodyUsed:response.bodyUsed,cloneUsed:copy.bodyUsed,repeated,cloneError:cloneUsed,xhr,text,textLength:text.length,json,tooLarge,status:copy.status,url:copy.url,contentType:copy.headers.get('content-type')};
  })().catch(e=>globalThis.__binaryTransportResult={error:e.name+':'+e.message});`);
  const result = await poll();
  if (result.error) throw new Error(result.error);
  const guestBytes = Buffer.from(result.bytes);
  check('QuickJS Fetch ArrayBuffer matches exact source bytes', guestBytes.equals(expected), { length: guestBytes.length, expected: expected.length });
  check('clone consumes an independent exact byte copy', Buffer.from(result.clone).equals(expected) && result.cloneUsed, { cloneLength: result.clone.length, cloneUsed: result.cloneUsed });
  check('bodyUsed and repeated read rejection', result.bodyUsed && result.repeated === 'TypeError' && result.cloneError === 'TypeError', { bodyUsed: result.bodyUsed, repeated: result.repeated, cloneError: result.cloneError });
  check('XMLHttpRequest arraybuffer is exact and has no responseText', result.xhr.status === 200 && Buffer.from(result.xhr.bytes).equals(expected) && result.xhr.text === '', { status: result.xhr.status, length: result.xhr.bytes.length, text: result.xhr.text });
  check('invalid UTF-8 text compatibility preserves replacement characters and NUL', result.text.includes('\uFFFD') && result.text.includes('\0'), { textLength: result.textLength, prefix: result.text.slice(0, 18), codes: Array.from(result.text.slice(0, 8), c => c.charCodeAt(0)) });
  check('JSON and response metadata remain available', result.json.ok === true && result.status === 200 && result.url.endsWith('/transport-binary.bin') && result.contentType, { json: result.json, status: result.status, url: result.url, contentType: result.contentType });
  check('bounded response rejects over 16 MiB', result.tooLarge.startsWith('QuotaExceededError:'), result.tooLarge);

  // Check the exact generated MP4 objects independently at source, HTTP and guest boundaries.
  for (const filename of ['low-init.mp4', 'low-1.m4s']) {
    const source = await readFile(`public/target/media-test/${filename}`);
    const wire = Buffer.from(await (await fetch(`${base}/target/media-test/${filename}`)).arrayBuffer());
    await guest(`globalThis.__mp4TransportResult=null;(async()=>{const r=await fetch('/target/media-test/${filename}');globalThis.__mp4TransportResult=Array.from(new Uint8Array(await r.arrayBuffer()))})().catch(e=>globalThis.__mp4TransportResult={error:e.name+':'+e.message})`);
    let received;
    for (let i = 0; i < 300; i++) { received = await guest('globalThis.__mp4TransportResult ?? null'); if (received) break; await page.waitForTimeout(25); }
    check(`${filename}: source, HTTP and QuickJS bytes identical`, !received.error && source.equals(wire) && source.equals(Buffer.from(received)), { source: source.length, wire: wire.length, guest: received.length, sourceHttp: source.equals(wire), sourceGuest: source.equals(Buffer.from(received)) });
  }
  await page.evaluate(() => {
    const streams = window.__ENGINE__.media.streams;
    const invoke = streams.invoke.bind(streams);
    window.__transportHostAppends = [];
    streams.invoke = function (id, method, args, bytes) {
      if (method === 'appendBuffer') window.__transportHostAppends.push(Array.from(bytes));
      return invoke(id, method, args, bytes);
    };
  });
  await guest(`globalThis.__sourceBufferTransportResult=null;(async()=>{
    const source=new MediaSource(),video=document.createElement('video');document.body.appendChild(video);video.src=URL.createObjectURL(source);
    await new Promise((resolve,reject)=>{source.addEventListener('sourceopen',resolve,{once:true});source.addEventListener('sourceclose',()=>reject(new Error('MediaSource closed')),{once:true})});
    const buffer=source.addSourceBuffer(${JSON.stringify(mseFixture.codec)});
    for(const name of ['low-init.mp4','low-1.m4s']){
      const body=await (await fetch('/target/media-test/'+name)).arrayBuffer();
      await new Promise((resolve,reject)=>{buffer.addEventListener('updateend',resolve,{once:true});buffer.addEventListener('error',()=>reject(new Error('SourceBuffer rejected '+name)),{once:true});try{buffer.appendBuffer(body)}catch(e){reject(e)}});
    }
    globalThis.__sourceBufferTransportResult={ok:true};
  })().catch(e=>globalThis.__sourceBufferTransportResult={error:e.name+':'+e.message})`);
  let appendResult;
  for (let i = 0; i < 400; i++) { appendResult = await guest('globalThis.__sourceBufferTransportResult ?? null'); if (appendResult) break; await page.waitForTimeout(25); }
  const hostAppends = await page.evaluate(() => window.__transportHostAppends);
  const sourceInit = await readFile('public/target/media-test/low-init.mp4');
  const sourceSegment = await readFile('public/target/media-test/low-1.m4s');
  check('SourceBuffer accepts initialization then first media segment', appendResult?.ok === true && hostAppends.length === 2, { result: appendResult, capturedAppends: hostAppends.length });
  check('host SourceBuffer bridge receives exact initialization bytes', hostAppends.length >= 1 && sourceInit.equals(Buffer.from(hostAppends[0])), { expected: sourceInit.length, received: hostAppends[0]?.length });
  check('host SourceBuffer bridge receives exact first media bytes', hostAppends.length >= 2 && sourceSegment.equals(Buffer.from(hostAppends[1])), { expected: sourceSegment.length, received: hostAppends[1]?.length });
  const replacement = await page.evaluate(async () => {
    const engine = window.__ENGINE__, oldRuntime = engine.scriptRuntime;
    const backend = engine.networkBackend, originalRequest = backend.request;
    let started = 0, abortObserved = 0, rejectLate = null, lateRejectIssued = false;
    backend.request = request => {
      started++;
      window.__pendingFetchStarted = started;
      request.signal?.addEventListener('abort', () => { abortObserved++; }, { once: true });
      return new Promise((_resolve, reject) => { rejectLate = reject; });
    };
    let disposal, controllersAfterDispose, pendingAfterDispose, replacementText, repeatedDisposalStable;
    try {
      window.__pendingFetchStarted = 0;
      oldRuntime.evalScript("globalThis.__lateFetch=fetch('/controlled-pending-response').then(()=>globalThis.__lateResolved=true,()=>globalThis.__lateRejected=true)");
      await new Promise((resolve, reject) => {
        const deadline = Date.now() + 5000;
        const poll = () => {
          if (window.__pendingFetchStarted === 1) { resolve(); return; }
          if (Date.now() >= deadline) { reject(new Error('controlled Fetch request never reached network backend')); return; }
          oldRuntime.pumpJobs();
          setTimeout(poll, 10);
        };
        poll();
      });
      await engine.loadDocument('<p>replacement document</p>', location.origin + '/replacement');
      disposal = oldRuntime.qualificationDisposal;
      controllersAfterDispose = oldRuntime.fetchAbortControllers.size;
      pendingAfterDispose = oldRuntime.fetchAbortControllers.size;
      replacementText = engine.document.body.textContent;
      rejectLate?.(new DOMException('controlled late response', 'AbortError'));
      lateRejectIssued = typeof rejectLate === 'function';
      await new Promise(resolve => setTimeout(resolve, 0));
      const firstDisposal = oldRuntime.qualificationDisposal;
      oldRuntime.dispose();
      repeatedDisposalStable = oldRuntime.qualificationDisposal === firstDisposal;
    } finally {
      backend.request = originalRequest;
      delete window.__pendingFetchStarted;
    }
    return { started, abortObserved, disposal, controllersAfterDispose, pendingAfterDispose, lateRejectIssued, replacementText, repeatedDisposalStable };
  });
  check('navigation aborts pending Fetch, releases its deferred handle, and safely ignores a late host rejection', replacement.started === 1 && replacement.abortObserved === 1 && replacement.disposal?.succeeded === true && replacement.disposal.contextAliveAfterDispose === false && replacement.disposal.runtimeAliveAfterDispose === false && replacement.disposal.pendingFetchRecordsBeforeDispose === 1 && replacement.disposal.pendingFetchDeferredHandlesReleased === 1 && replacement.disposal.ownerMapEntriesAfterExplicitRelease === 0 && replacement.controllersAfterDispose === 0 && replacement.pendingAfterDispose === 0 && replacement.lateRejectIssued && replacement.repeatedDisposalStable && replacement.replacementText.includes('replacement document'), replacement);
  console.log(JSON.stringify(results, null, 2));
} finally {
  await browser.close().catch(() => {});
}
