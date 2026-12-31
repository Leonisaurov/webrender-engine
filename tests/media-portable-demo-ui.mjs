import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
import pw from './cdp.mjs';
const pagesDir=process.env.PORTABLE_DEMO_PAGES_DIR,dir=pagesDir?resolve(pagesDir,'portable-media-demo'):mkdtempSync(join(tmpdir(),'portable-media-demo-')),out='artifacts/portable-fmp4';
mkdirSync(out,{recursive:true});if(!pagesDir)execFileSync('node',['scripts/build-portable-media-demo.mjs',dir],{stdio:'inherit'});
const projectPrefix='/webrender-engine/',demoPrefix=projectPrefix+'portable-media-demo/';
const requests=[];let delayed=false;
const server=createServer((req,res)=>{
 const raw=new URL(req.url,'http://127.0.0.1').pathname;
 if(pagesDir&&raw===projectPrefix){res.writeHead(200,{'Content-Type':'text/html'}).end(readFileSync(resolve(pagesDir,'index.html')));return;}
 if(pagesDir&&!raw.startsWith(demoPrefix)){res.writeHead(404).end();return;}
 const relative=pagesDir?'/'+raw.slice(demoPrefix.length):raw;
 const path=relative==='/'?'/index.html':relative;
 if(!/^\/(?:index\.html|portable-media-demo\.js|fixtures\/[A-Za-z0-9.-]+)$/.test(path)){res.writeHead(404).end();return;}
 let data;try{data=readFileSync(resolve(dir,'.'+path));}catch{res.writeHead(404).end();return;}
 const row={path,requestMs:Date.now(),sentMs:0,aborted:false};requests.push(row);res.on('close',()=>{if(!res.writableEnded)row.aborted=true;});
 const mime=path.endsWith('.html')?'text/html':path.endsWith('.js')?'text/javascript':path.endsWith('.m3u8')?'application/vnd.apple.mpegurl':path.endsWith('.mpd')?'application/dash+xml':'video/mp4';
 const send=()=>{if(res.destroyed){row.aborted=true;return;}row.sentMs=Date.now();res.writeHead(200,{'Content-Type':mime,'Cache-Control':'no-store','Content-Length':data.length}).end(data);};
 if(delayed&&path==='/fixtures/low-10.m4s')setTimeout(send,1000);else send();
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port,base=origin+projectPrefix,url=pagesDir?origin+demoPrefix:origin+'/',sleep=ms=>new Promise(r=>setTimeout(r,ms));
let browser;
try{
 if(pagesDir){const html=await (await fetch(base)).text(),href=/<a id="portable-media-link"[^>]*href="([^"]+)"/.exec(html)?.[1];assert.ok(href,'actual Pages navigation link');assert.equal(new URL(href,base).href,url);const demo=await (await fetch(url)).text();assert.match(demo,/portable-media-demo\.js\?v=[0-9a-f]{12}/);}
 browser=await pw.chromium.launch({args:['--no-proxy-server']});
 const click=async(page,selector)=>{
  const b=await page.evaluate(sel=>{const e=document.querySelector(sel);if(!e||e.disabled)throw Error('Control disabled: '+sel);const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};},selector);
  await page.send('Input.dispatchMouseEvent',{type:'mousePressed',x:b.x,y:b.y,button:'left',clickCount:1});
  await page.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:b.x,y:b.y,button:'left',clickCount:1});
 };
 const key=async(page,key,code,modifiers=0)=>{await page.send('Input.dispatchKeyEvent',{type:'keyDown',key,code,modifiers});await page.send('Input.dispatchKeyEvent',{type:'keyUp',key,code,modifiers});};
 const enterTime=async(page,value)=>{await click(page,'#seektime');await page.send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'a',code:'KeyA',modifiers:2,windowsVirtualKeyCode:65,commands:['selectAll']});await page.send('Input.dispatchKeyEvent',{type:'keyUp',key:'a',code:'KeyA',modifiers:2,windowsVirtualKeyCode:65});await page.send('Input.insertText',{text:String(value)});assert.equal(await page.evaluate(()=>document.querySelector('#seektime').valueAsNumber),value,'numeric seek control receives trusted input');await click(page,'#seek');};
 const state=page=>page.evaluate(()=>{const s=document.querySelector('#status'),canvas=document.querySelector('#screen'),p=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;let nonzero=0;for(let i=0;i<p.length;i+=64)if(p[i]||p[i+1]||p[i+2])nonzero++;return {state:s.dataset.state,pos:Number(s.dataset.positionUs),text:s.textContent,detail:document.querySelector('#detail').textContent,error:document.querySelector('#error').hidden?'':document.querySelector('#error').textContent,nonzero,mediaElements:document.querySelectorAll('video,audio').length,mediaSourceAttempts:window.mediaSourceAttempts??0};});
 const wait=async(page,st,min=0)=>{const limit=Date.now()+8000;while(Date.now()<limit){const s=await state(page);if(s.state===st&&s.pos>=min)return s;if(s.state==='error')throw Error(JSON.stringify(s));await sleep(40);}throw Error('Timeout '+st+' '+JSON.stringify(await state(page)));};
 const page=await browser.newPage();
 await page.send('Emulation.setDeviceMetricsOverride',{width:960,height:1000,deviceScaleFactor:1,mobile:false});
 await page.send('Page.addScriptToEvaluateOnNewDocument',{source:'window.mediaSourceAttempts=0;Object.defineProperty(window,"MediaSource",{configurable:true,value:class{constructor(){window.mediaSourceAttempts++;throw Error("Forbidden MediaSource")}}});'});
 await page.goto(url);await wait(page,'idle');
 await click(page,'#play');const first=await wait(page,'playing',250000);assert.ok(first.nonzero>0);
 await click(page,'#pause');const paused=await wait(page,'paused');await sleep(200);assert.equal((await state(page)).pos,paused.pos);
 await click(page,'#play');await wait(page,'playing',paused.pos+100000);await click(page,'#pause');await wait(page,'paused');
 const before=requests.filter(r=>r.path.endsWith('.m4s')).map(r=>r.path);assert.ok(before.every(p=>/-(1|2)\.m4s$/.test(p)));
 await click(page,'#seek');const forward=await wait(page,'paused',8400000);assert.equal(forward.pos,8400000);assert.ok(forward.nonzero>0);
 await page.screenshot({path:join(out,'portable-media-demo-hls.png')});
 await click(page,'#play');await wait(page,'playing',8600000);await click(page,'#pause');await wait(page,'paused');
 await enterTime(page,4.4);await page.waitForFunction(()=>document.querySelector('#status').dataset.state==='paused'&&Number(document.querySelector('#status').dataset.positionUs)===4400000);const back=await state(page);assert.equal(back.pos,4400000);assert.ok(back.nonzero>0);
 delayed=true;await enterTime(page,10.4);await wait(page,'seeking');await page.waitForFunction(()=>document.querySelector('#status').dataset.state==='seeking');await sleep(100);
 await click(page,'#stop');await wait(page,'idle');await sleep(100);
 assert.ok(requests.some(r=>r.path==='/fixtures/low-10.m4s'&&r.aborted),'actual pending seek canceled');
 assert.ok(!requests.some(r=>['/fixtures/low-3.m4s','/fixtures/high-3.m4s','/fixtures/low-7.m4s','/fixtures/high-7.m4s'].includes(r.path)),'skipped media was not eagerly fetched');
 assert.equal((await state(page)).mediaSourceAttempts,0);
 const hlsRequests=requests.slice();requests.length=0;delayed=false;
 await click(page,'#format');await key(page,'ArrowDown','ArrowDown');await key(page,'Enter','Enter');assert.equal(await page.evaluate(()=>document.querySelector('#format').value),'dash');
 await click(page,'#play');await wait(page,'playing',250000);await click(page,'#pause');await wait(page,'paused');
 await enterTime(page,8.4);const dash=await wait(page,'paused',8400000);assert.equal(dash.pos,8400000);assert.ok(dash.nonzero>0);assert.equal(dash.mediaElements,0);assert.equal(dash.mediaSourceAttempts,0);
 await page.screenshot({path:join(out,'portable-media-demo-dash.png')});
 await click(page,'#stop');await wait(page,'idle');
 assert.ok(requests.some(r=>r.path==='/fixtures/adaptive.mpd'));assert.ok(requests.every(r=>!r.path.endsWith('.m3u8')));
 const unsupported=await browser.newPage();await unsupported.send('Page.addScriptToEvaluateOnNewDocument',{source:'Object.defineProperty(window,"VideoDecoder",{configurable:true,value:undefined});'});await unsupported.goto(url);await wait(unsupported,'unsupported');assert.equal(await unsupported.evaluate(()=>document.querySelector('#play').disabled),true);assert.ok((await state(unsupported)).error.includes('no se usará MediaSource'));
 const result={url,pagesMode:!!pagesDir,first,paused,forward,back,dash,hlsRequests,dashRequests:requests,unsupported:await state(unsupported)};
 writeFileSync(join(out,'portable-media-demo-ui.json'),JSON.stringify(result,null,2));console.log('PORTABLE_MEDIA_DEMO_UI_OK '+JSON.stringify({first:first.pos,paused:paused.pos,forward:forward.pos,back:back.pos,dash:dash.pos,mediaSourceAttempts:dash.mediaSourceAttempts,aborted:hlsRequests.filter(r=>r.aborted).map(r=>r.path),unsupported:result.unsupported.state,pagesMode:!!pagesDir,url}));
}finally{try{if(browser)await browser.close();}finally{server.close();if(!pagesDir)rmSync(dir,{recursive:true,force:true});}}
