import assert from 'node:assert/strict';
import { build } from 'esbuild';
import pw from './cdp.mjs';
import { PNG } from 'pngjs';

const plugin={name:'ordinary-preferences-no-guest',setup(b){
 b.onResolve({filter:/^\.\/js\/runtime$/},()=>({path:'disabled',namespace:'ordinary-preferences'}));
 b.onLoad({filter:/.*/,namespace:'ordinary-preferences'},()=>({contents:"export class ScriptRuntime{static async create(){throw new Error('Guest script disabled')}}",loader:'js'}));
}};
const bundle=await build({entryPoints:['src/engine/engine.ts'],bundle:true,platform:'browser',format:'iife',globalName:'AuroraPreferences',write:false,plugins:[plugin]});
const fixture=`<!doctype html><html><head><style>
html,body{margin:0;padding:0;background:white;font:16px Arial,sans-serif}
.row{position:relative;height:54px;width:290px;margin:5px 0 0 10px}
.choice{display:block;width:240px;height:42px;background:rgb(238,238,238);line-height:42px;padding-left:10px}
input:checked + .choice{background:rgb(32,140,80)}
.hidden{display:none}
.visually-hidden{position:absolute;width:1px;height:1px;clip-path:inset(50%);overflow:hidden}
.implicit{position:relative;display:block;width:240px;height:42px;background:rgb(238,238,238)}
.implicit .choice{position:absolute;top:0;left:0}
.opacity{position:absolute;opacity:0;left:0;top:0;width:18px;height:18px}
#under{position:absolute;left:10px;top:0;width:240px;height:42px;background:rgb(90,130,200);border:0}
#decoration{position:absolute;left:10px;top:0;width:240px;height:42px;z-index:3;pointer-events:none;line-height:42px;background:transparent}
#active-decoration{position:absolute;left:170px;top:0;width:55px;height:32px;pointer-events:auto}
#save{display:block;margin:8px 10px;width:160px;height:36px}
</style></head><body><form action="/preferences-result">
<div class="row"><input id="news" class="hidden" type="checkbox" name="news" value="yes"><label class="choice" id="news-label" for="news">Weekly newsletter</label></div>
<div class="row"><input id="reminders" class="visually-hidden" type="checkbox" name="reminders" value="yes"><label class="choice" id="rem-label" for="reminders"><span>Appointment reminders</span></label></div>
<div class="row"><label class="implicit"><input id="sounds" class="opacity" type="checkbox" name="sounds" value="yes"><span class="choice" id="sounds-label">Notification sounds</span></label></div>
<div class="row"><input id="digest" type="checkbox" name="digest" value="yes"><label for="digest">Daily digest</label></div>
<div class="row"><button id="under" type="button">Preview</button><div id="decoration">Decorative watermark<button id="active-decoration" type="button">Help</button></div></div>
<button id="save" type="submit">Save</button></form></body></html>`;
const browser=await pw.chromium.launch({args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:760,height:400}});
 await page.goto(process.env.BASE_URL||'http://127.0.0.1:3000',{waitUntil:'domcontentloaded'});
 await page.evaluate(bundle.outputFiles[0].text);
 await page.evaluate(async fixture=>{
   document.body.innerHTML='';document.body.style.cssText='margin:0;padding:0;background:white';
   const canvas=document.createElement('canvas');canvas.width=340;canvas.height=390;canvas.style.cssText='position:absolute;left:0;top:0;width:340px;height:390px';document.body.append(canvas);
   const iframe=document.createElement('iframe');iframe.style.cssText='position:absolute;left:380px;top:0;width:340px;height:390px;border:0';document.body.append(iframe);
   const ready=new Promise(resolve=>iframe.onload=resolve);iframe.srcdoc=fixture;await ready;
   const engine=new window.AuroraPreferences.RenderEngine({canvas,viewport:{width:340,height:390},pageScripting:{javascript:false,lua:false},mediaFeatures:{scripting:'none'}});
   window.ordinaryEngine=engine;window.ordinaryFrame=iframe;window.ordinaryEvents={engine:[],reference:[]};
   await engine.loadDocument(fixture,'https://preferences.test/settings');
   engine.navigate=url=>window.ordinaryNav=url;
   for(const [doc,events] of [[engine.document,window.ordinaryEvents.engine],[iframe.contentDocument,window.ordinaryEvents.reference]]){
     for(const id of ['under','active-decoration'])doc.getElementById(id).addEventListener('click',()=>events.push(id));
   }
   iframe.contentDocument.querySelector('form').addEventListener('submit',e=>{e.preventDefault();window.referenceEntries=[...new iframe.contentWindow.FormData(e.target)];});
 },fixture);
 await page.waitForTimeout(400);
 const state=()=>page.evaluate(()=>{
   const engine=window.ordinaryEngine, ref=window.ordinaryFrame.contentDocument;
   const ids=['news','reminders','sounds','digest'];
   const css=['news-label','rem-label','sounds-label'];
   const e=engine.document, style=(id)=>e.getElementById(id)._computedStyle?.get('background-color');
   return {engine:ids.map(id=>e.getElementById(id).checked),reference:ids.map(id=>ref.getElementById(id).checked),
     engineColor:css.map(style),referenceColor:css.map(id=>ref.defaultView.getComputedStyle(ref.getElementById(id)).backgroundColor),
     events:window.ordinaryEvents,nav:window.ordinaryNav??null,entries:window.referenceEntries??null};
 });
 const rows=[];
 const click=async(x,y,name)=>{
   for(const at of [x,x+380]){
     await page.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:at,y,button:'none'});
     await page.send('Input.dispatchMouseEvent',{type:'mousePressed',x:at,y,button:'left',buttons:1,clickCount:1});
     await page.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:at,y,button:'left',buttons:0,clickCount:1});
   }await page.waitForTimeout(120);
   const result=await state();
   const png=PNG.sync.read(await page.screenshot({path:'evidence/preference-'+rows.length+'.png'}));
   const pix=(x,y)=>Array.from(png.data.subarray((y*png.width+x)*4,(y*png.width+x)*4+4));
   const points=[[240,25],[240,84],[240,143]];
   result.enginePixels=points.map(([x,y])=>pix(x,y));result.referencePixels=points.map(([x,y])=>pix(x+380,y));
   rows.push({name,...result});console.log(name,JSON.stringify(result));
 };
 await click(105,24,'newsletter label');
 await click(105,83,'reminder nested label');
 await click(105,142,'sound implicit label');
 await click(17,194,'visible digest control');
 await click(65,261,'watermark over ordinary preview button');
 await click(196,255,'interactive descendant of decorative overlay');
 await click(85,317,'submit preference form');
 const norm=c=>c?.replace(/\s/g,'');
 const fails=rows.filter(r=>JSON.stringify(r.engine)!==JSON.stringify(r.reference)||JSON.stringify(r.engineColor.map(norm))!==JSON.stringify(r.referenceColor.map(norm))||JSON.stringify(r.events.engine)!==JSON.stringify(r.events.reference)||JSON.stringify(r.enginePixels)!==JSON.stringify(r.referencePixels));
 console.log('ORDINARY_PREFERENCES_RESULTS',JSON.stringify(rows));
 assert.equal(fails.length,0,JSON.stringify(fails.map(r=>r.name)));
 const end=rows.at(-1);assert.deepEqual(end.reference,[true,true,true,true]);assert.deepEqual(end.events.reference,['under','active-decoration']);
 assert.deepEqual(end.entries,[['news','yes'],['reminders','yes'],['sounds','yes'],['digest','yes']]);
 assert.equal(end.nav,'https://preferences.test/preferences-result?news=yes&reminders=yes&sounds=yes&digest=yes');
}finally{await browser.close();}
