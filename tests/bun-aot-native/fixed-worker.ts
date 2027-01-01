// Test-only fixed Nébula fixture from exact L12 engine; real native Pango
// metrics and Cairo SVG/image replay provided by bounded host IPC.
import { readSync, writeSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { RenderEngine } from '../../src/engine/engine';
import { CanvasRecorder, CanvasPath2D } from '../../android/engine/canvas-recorder';
import { createAndroidTextBackend } from '../../android/engine/text-backend';
import { traceSvgPathData, renderSvgElement, svgNaturalSize } from '../../src/engine/svg/svgrender';
import { HTMLParser } from '../../src/engine/html/parser';
import { Element } from '../../src/engine/dom/nodes';
import type { NetworkBackend, NetworkRequest, NetworkResponse } from '../../src/engine/network';
import type { SchedulerBackend } from '../../src/engine/scheduler';
import type { Box } from '../../src/engine/layout/box';

declare const Bun: {file(path:string): {text():Promise<string>;arrayBuffer():Promise<ArrayBuffer>};};
const host=globalThis as any;
const origin='https://fixture.invalid';
const root=origin+'/target/';
const nebula=host.process.argv.includes('--nebula');
const html=await Bun.file(nebula?'public/target/index.html':'linux/native/fixture.html').text();
const assets=new Map<string,string>();
if(nebula)for(const name of ['styles.css','img/hero-dashboard.svg','img/showcase-analytics.svg','img/showcase-flows.svg','img/showcase-collab.svg'])
 assets.set(root+name,await Bun.file('public/target/'+name).text());
const fonts=new Set<string>();
const decodedAssets=new Map<string,{id:string;width:number;height:number;commands:unknown[]}>();
if(nebula)for(const name of ['fonts/InterVariable.woff2','fonts/SpaceGroteskVariable.woff2']){
 const bytes=await Bun.file('public/target/'+name).arrayBuffer();
 if(bytes.byteLength<1000)throw new Error('missing original font '+name);
 fonts.add(root+name);
}
let unexpected=0, resourceCount=0, imageCount=0;
const networkBackend:NetworkBackend={
 async request(r:NetworkRequest):Promise<NetworkResponse>{
  const body=assets.get(r.url);
  if(body===undefined || (r.destination!=='stylesheet' && r.destination!=='svg') || (r.method&&r.method!=='GET')){
   unexpected++;throw new Error('unapproved network '+r.destination+' '+r.url);
  }
  resourceCount++;
  return {status:200,statusText:'OK',url:r.url,redirected:false,type:'basic',headers:{'content-type':r.destination==='stylesheet'?'text/css':'image/svg+xml'},body};
 }
};
class ImageShim {
 naturalWidth=0; naturalHeight=0; width=0;height=0;complete=false; crossOrigin='';
 onload:(()=>void)|null=null; onerror:(()=>void)|null=null;
 // CanvasRecorder uses a deterministic native asset descriptor when necessary.
 __auroraAndroidImageId='';
 set src(url:string){
  const descriptor=decodedAssets.get(url);
  if(!descriptor){unexpected++;queueMicrotask(()=>this.onerror?.());return;}
  this.naturalWidth=this.width=descriptor.width;this.naturalHeight=this.height=descriptor.height;
  this.__auroraAndroidImageId=descriptor.id;
  this.complete=true;imageCount++;queueMicrotask(()=>this.onload?.());
 }
}
class FontShim {
 readonly status='loaded';
 constructor(readonly family:string,readonly source:string,readonly descriptors:unknown){}
 async load(){
  const url=this.source.match(/url\("([^"]+)"\)/)?.[1];
  if(!url||!fonts.has(url)){unexpected++;throw new Error('unknown font '+this.source);}
  // L12 native host refuses remote font registration; real Pango resolves
  // the installed family fallback. Do not invent successful font loading.
  throw new Error('Native font registration is unsupported');
 }
}
class NativePath extends CanvasPath2D {
 constructor(source?:string|CanvasPath2D){super(source,(c,d)=>traceSvgPathData(c,d));}
}
host.Intl={};host.Path2D=NativePath; host.Image=ImageShim;host.FontFace=FontShim;
host.window={devicePixelRatio:1,location:{href:root+'index.html',origin,protocol:'https:'},matchMedia:()=>({matches:false,addEventListener(){},removeEventListener(){}}),addEventListener(){},removeEventListener(){},__noShadows:true,Path2D:NativePath};
host.document={createElement(tag:string){if(tag==='canvas')return new CanvasRecorder(1,1).canvas;throw new Error('unexpected host element '+tag);},fonts:{add(){},delete(){}}};
host.window.document=host.document;
const scheduler:SchedulerBackend={now:()=>0,requestFrame:()=>0,cancelFrame(){},setTimeout(cb,ms){return setTimeout(cb,ms);},clearTimeout(h){clearTimeout(h as number);},setInterval(cb,ms){return setInterval(cb,ms);},clearInterval(h){clearInterval(h as number);}};
const textBackendFactory=()=>createAndroidTextBackend(payload=>hostRequest(1,payload,16384));
function decodeFixtureAssets(){
 decodedAssets.clear();
 for(const [url,source] of assets){
  if(!url.endsWith('.svg'))continue;
  const rootText=source.match(/<svg[\s\S]*<\/svg>/i)?.[0];
  if(!rootText)throw new Error('Missing fixture SVG root');
  const el=HTMLParser.parseFragment(rootText).childNodes.find(n=>n.nodeType===1&&(n as Element).tagName==='svg') as Element|undefined;
  if(!el)throw new Error('Missing parsed fixture SVG');
  const nodes=[el,...Array.from(el.descendants()).filter(n=>n.nodeType===1) as Element[]];
  if(nodes.length>4096)throw new Error('SVG element limit');
  for(const node of nodes){
   if(['script','foreignobject','image','iframe','object','embed','animate','animatetransform','animatemotion','set'].includes(node.tagName.toLowerCase()))throw new Error('Unexpected active fixture SVG');
   const href=node.getAttribute('href')??node.getAttribute('xlink:href');
   if(href&&!href.startsWith('#'))throw new Error('External SVG reference');
  }
  const size=svgNaturalSize(el),width=Math.ceil(size.width),height=Math.ceil(size.height);
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<1||height<1||width>1024||height>1024||width*height>1024*1024)throw new Error('SVG fixture dimensions');
  const recorder=new CanvasRecorder(width,height);renderSvgElement(el,recorder.context,0,0,width,height);
  const id=createHash('sha256').update(source,'utf8').digest('hex');
  const row={id,width,height,commands:JSON.parse(recorder.toJSON()) as unknown[]};
  if(hostRequest(2,JSON.stringify(row),1024*1024)!=='OK')throw new Error('Native SVG host rejected '+url);
  decodedAssets.set(url,row);
 }
}
type Times={parse:number;cascade:number;layout:number;total:number;load:number;imageWait:number;secondFlush:number;paint:number;serialization:number};
async function run(){
 unexpected=0;resourceCount=0;imageCount=0;
 const viewport={width:960,height:700};
 const recorder=new CanvasRecorder(viewport.width,viewport.height);
 const engine=new RenderEngine({canvas:recorder.canvas,viewport,dpr:1,textBackend:textBackendFactory(),networkBackend,scheduler,
  pageScripting:{javascript:false,lua:false},showScrollbars:false,mediaFeatures:{pointer:'coarse',anyPointer:['coarse'],hover:'none',anyHover:'none',scripting:'none',displayMode:'standalone'}});
 const begin=performance.now();
 try{
  decodeFixtureAssets();
  await engine.loadDocument(html,root+'index.html');
  const loaded=performance.now();
  if(!engine.document||!engine.ready||engine.scriptRuntime||engine.luaRuntime)throw new Error('no ready static document / guest execution');
  await engine.resources.loadDocumentImages(engine.document,root+'index.html');
  const images=performance.now();
  let styleStart=images,layoutStart=images,styleSeen=false,layoutSeen=false;
  engine.flushLayout(phase=>{if(phase==='style'){styleStart=performance.now();styleSeen=true;}else{layoutStart=performance.now();layoutSeen=true;}});
  const flush=performance.now();
  if(!styleSeen||!layoutSeen)throw new Error('expected second style and layout flush');
  recorder.resetCommands();
  engine.paint();
  const painted=performance.now();
  const list=recorder.toJSON();
  const serialized=performance.now();
  const commands=JSON.parse(list);
  const boxes:(number|string)[][]=[];
  const gather=(b:Box)=>{boxes.push([b.element.tagName,b.element.id||'',b.x,b.y,b.width,b.height,b.contentW,b.contentH]);for(const child of b.children)gather(child);};
  if(!engine.rootBox)throw new Error('missing box tree');
  gather(engine.rootBox);
  if(boxes.length<(nebula?100:5)||commands.length<(nebula?50:5)||(nebula&&(resourceCount<5||imageCount<4))||unexpected)throw new Error('insufficient real scene '+JSON.stringify({boxes:boxes.length,commands:commands.length,resourceCount,imageCount,unexpected}));
  const times:Times={parse:0,cascade:layoutStart-styleStart,layout:flush-layoutStart,total:serialized-begin,load:loaded-begin,imageWait:images-loaded,secondFlush:flush-images,paint:painted-flush,serialization:serialized-painted};
  return {times,geometry:{boxes,commands,documentWidth:engine.documentWidth,documentHeight:engine.documentHeight,resourceCount,imageCount,bytes:list.length}};
 }finally{engine.destroy();}
}
// This disposable diagnostic accepts only fixed local fixture commands (no HTML,
// URL, script or filesystem paths from the caller). Dedicated inherited pipes
// avoid mixing engine console output with the framed protocol.
const CAP=2*1024*1024, MAGIC=0x31525541;
function readExact(fd:number,buf:Uint8Array):boolean{
 let off=0;while(off<buf.length){const n=readSync(fd,buf,off,buf.length-off,null);if(n===0){if(off!==0)throw new Error('truncated header');return false;}off+=n;}return true;
}
function writeExact(fd:number,buf:Uint8Array){
 let off=0;while(off<buf.length){const n=writeSync(fd,buf,off,buf.length-off,null);if(n<=0)throw new Error('closed output');off+=n;}
}
let activeRequest=0,nestedCount=0;
function hostRequest(status:number,text:string,limit:number):string{
 if(!activeRequest||++nestedCount>16384)throw new Error('Host request count exceeded');
 const payload=new TextEncoder().encode(text);
 if(!payload.length||payload.length>limit)throw new Error('Host request byte limit');
 const h=new Uint8Array(20),v=new DataView(h.buffer);
 v.setUint32(0,MAGIC,true);v.setUint32(4,activeRequest,true);v.setUint32(8,status,true);v.setUint32(12,payload.length,true);
 writeExact(4,h);writeExact(4,payload);
 const response=new Uint8Array(16);
 if(!readExact(3,response))throw new Error('Host response closed');
 const r=new DataView(response.buffer),n=r.getUint32(12,true);
 if(r.getUint32(0,true)!==MAGIC||r.getUint32(4,true)!==activeRequest||r.getUint32(8,true)!==0x100+status||!n||n>16384)throw new Error('Invalid host reply');
 const data=new Uint8Array(n);if(!readExact(3,data))throw new Error('Host response truncated');
 return new TextDecoder().decode(data);
}
async function ipc(){
 let previousId=0,renderCount=0;
 let cache:Uint8Array|null=null;
 for(let i=0;i<50;i++){
  const header=new Uint8Array(16);
  if(!readExact(3,header))return;
  const d=new DataView(header.buffer),magic=d.getUint32(0,true),id=d.getUint32(4,true),op=d.getUint32(8,true),len=d.getUint32(12,true);
  if(magic!==MAGIC||id!==previousId+1||len!==0||op<1||op>4)throw new Error('invalid fixed request');
  previousId=id;
  const start=performance.now();
  let payload:Uint8Array=new Uint8Array(0);
  if(op===2){
   if(++renderCount>10)throw new Error('render count exceeded');
   activeRequest=id;nestedCount=0;
   const result=await run();activeRequest=0;
   cache=new TextEncoder().encode(JSON.stringify(result.geometry));
   if(cache.length>CAP)throw new Error('response exceeds cap');
   payload=cache;
  }else if(op===3){
   if(!cache)throw new Error('no prior frame');
   payload=cache;
  }
  const elapsed=Math.round((performance.now()-start)*1000);
  const response=new Uint8Array(20),v=new DataView(response.buffer);
  v.setUint32(0,MAGIC,true);v.setUint32(4,id,true);v.setUint32(8,0,true);v.setUint32(12,payload.length,true);v.setUint32(16,elapsed,true);
  writeExact(4,response);writeExact(4,payload);
  if(op===4)return;
 }
 throw new Error('command count exceeded');
}
if(!host.process.argv.includes('--ipc'))throw new Error('Diagnostic requires owned IPC');
await ipc();
