import {LUA_FIDELITY_RESULT_LIMIT} from './converter/game-host-profile.ts';
import { setupCodeEditor } from './pages-editor.js';
import { createConverterClient } from './pages-converter-client.js';
import { importPlaygroundFiles } from './pages-import.js';
import {addAssets,bindAssets,collectAssets,cloneAssets,validAssets,assetReference,withAssetWorkspaceLock} from './pages-assets.js';
import { clavopolis } from './pages-clavopolis.js';
import { pollito } from './pages-pollito.js';
import { buscaminas } from './pages-buscaminas.js';
import { sunnyCluck } from './pages-sunny-cluck.js';
// Editor host UI only. All document rendering and Lua execution is performed by Aurora.
const fields={html:document.getElementById('play-html'),css:document.getElementById('play-css'),lua:document.getElementById('play-lua'),javascript:document.getElementById('play-javascript')};
const runButton=document.getElementById('play-run');
const state=document.getElementById('play-state');
const selection=document.getElementById('play-example');
const legacyStorageKey='aurora-playground-draft-v1';
const workspaceKey='aurora-playground-workspace-v2';
let codeEditor=null;
let projectLanguage='lua',projectRuntime='plain',projectStrategy='original',projectComparison=null,projectExternal=null,converting=false;
const comparisonPath=/^target\/(?:[\w-]+\/)*[\w.-]+\.html?$/i;
const comparisonSlot='<!-- AURORA_COMPARISON_SCRIPT_SLOT -->';
const bundleFile=document.getElementById('play-bundle-file'),bundleWrap=document.getElementById('play-bundle-wrap');
let projectBundle=null,bundleIndex=0;
const sourceName=/^[\w-]+\.lua$/i;
function cloneBundle(entries){return entries==null?null:entries.map(e=>({...e}));}
const isAudioBundle=entries=>Array.isArray(entries)&&entries.length===2&&entries[0]?.kind==='js-external'&&entries[0]?.path==='audio-fixture.js'&&entries[1]?.kind==='js-inline';
function validBundle(entries){if(isAudioBundle(entries)){return !entries[1].path&&entries.every((e,i)=>typeof e.source==='string'&&!e.moduleName&&e.slot==='<!-- AURORA_COMPARISON_BUNDLE_'+i+' -->')&&entries[0].source.length<=524352&&/^\s*var\s+audioFixture\s*=\s*"[A-Za-z0-9+/]*={0,2}"\s*;\s*$/.test(entries[0].source)&&entries[1].source.length<=48000;}if(Array.isArray(entries)&&entries.length===2&&entries[0]?.kind==='js-external'&&entries[1]?.kind==='js-inline'){return entries[0].path==='mse-fixture.js'&&!entries[1].path&&entries.every((e,i)=>typeof e.source==='string'&&!e.moduleName&&e.slot==='<!-- AURORA_COMPARISON_BUNDLE_'+i+' -->')&&entries.reduce((n,e)=>n+e.source.length,0)<=48000;}return entries===null||Array.isArray(entries)&&entries.length>0&&entries.length<=16&&entries.reduce((size,e)=>size+(typeof e?.source==='string'?e.source.length:50000),0)<=48000&&entries.every((e,i)=>e&&['lua-inline','lua-module','lua-defer'].includes(e.kind)&&typeof e.source==='string'&&e.slot==='<!-- AURORA_COMPARISON_BUNDLE_'+i+' -->'&&(e.kind==='lua-inline'?!e.path:sourceName.test(e.path??''))&&(e.kind==='lua-module'?e.moduleName==='./'+e.path.replace(/\.lua$/,''):!e.moduleName))&&new Set(entries.filter(e=>e.path).map(e=>e.path)).size===entries.filter(e=>e.path).length;}
function currentBundle(){const entries=cloneBundle(projectBundle);if(entries&&(!isAudioBundle(entries)||bundleIndex===1))entries[bundleIndex].source=fields[projectLanguage].value;return entries;}
function refreshBundleFiles(){bundleWrap.hidden=!projectBundle;bundleFile.setAttribute('aria-label',projectLanguage==='javascript'?'Archivo JavaScript':'Archivo Lua');bundleFile.replaceChildren();if(projectBundle)projectBundle.forEach((e,i)=>{const option=document.createElement('option');option.value=String(i);option.textContent=e.path||'Script inline '+(i+1);if(isAudioBundle(projectBundle)&&i===0){option.disabled=true;option.textContent+=' (datos de solo lectura)';}bundleFile.append(option);});bundleFile.value=String(bundleIndex);}
function singleSlotHtml(code){if(!code.bundle)return code.html;let html=code.html;if(code.language==='javascript'){for(let i=0;i<code.bundle.length;i++){const e=code.bundle[i];if(html.split(e.slot).length!==2)throw new Error('Falta una posición original de script.');html=html.replace(e.slot,i===code.bundle.length-1?comparisonSlot:'');}return html;}for(const e of code.bundle){if(html.split(e.slot).length!==2)throw new Error('Falta una posición original de script.');html=html.replace(e.slot,'');}const end=html.toLowerCase().lastIndexOf('</body>');if(end<0)throw new Error('La página de varios scripts requiere body.');return html.slice(0,end)+comparisonSlot+html.slice(end);}
const strategySelect=document.getElementById('play-convert-strategy');
const languageSelect=document.getElementById('play-script-language'),convertButton=document.getElementById('play-convert'),convertNote=document.getElementById('play-convert-note'),cancelConvertButton=document.getElementById('play-convert-cancel');
let conversionJob=null,projectRevision=0;
const examples={
clavopolis,
pollito,
buscaminas,
sunnyCluck,
canvasLab:{"html":"<main class=\"studio\">\n  <small>AURORA · CANVAS 2D</small>\n  <h1>Horizontes</h1>\n  <p>Haz clic en el cielo o cambia de escena.</p>\n  <canvas id=\"landscape\" width=\"320\" height=\"180\"></canvas>\n  <button id=\"next-scene\">Cambiar paisaje</button>\n  <span id=\"scene-name\">Amanecer</span>\n</main>","css":"* { box-sizing: border-box; }\nbody { margin: 0; padding: 24px; color: #f0f4ff; background: #151d2d; font: 16px system-ui; }\n.studio { max-width: 420px; margin:auto; padding: 20px; border: 1px solid #46536b; border-radius: 16px; background: #202b40; }\nsmall { color: #b6c5e8; letter-spacing:2px; }\nh1 { margin: 6px 0; font-size: 28px; }\np { color: #c2cadc; }\ncanvas { display:block; width:320px; height:180px; max-width:100%; background:#283a55; border-radius:10px; cursor:pointer; margin:18px 0; }\nbutton { background:#c1d9ff; color:#18263c; border:0; border-radius:8px; padding:10px 14px; font:inherit; cursor:pointer; }\nspan { margin-left:10px; color:#d5e4ff; }","lua":"local canvas = document:getElementById(\"landscape\")\nlocal ctx = canvas:getContext(\"2d\")\nlocal label = document:getElementById(\"scene-name\")\nlocal palettes = {\n  {\"Amanecer\", \"#F2A77D\", \"#FFD899\", \"#624D78\", \"#293F5C\", \"#F7E2BF\"},\n  {\"Montaña\", \"#8CC7E8\", \"#F8E9B6\", \"#658E9B\", \"#355A59\", \"#DBF4E6\"},\n  {\"Medianoche\", \"#202D57\", \"#CFD9FF\", \"#4B5185\", \"#15293A\", \"#A9C5F4\"}\n}\nlocal scene = 1\nlocal function mountain(color, x, y, peak, right)\n  ctx.fillStyle = color\n  ctx:beginPath()\n  ctx:moveTo(x, 145)\n  ctx:lineTo(peak, y)\n  ctx:lineTo(right, 145)\n  ctx:closePath()\n  ctx:fill()\nend\nlocal function draw()\n  local p = palettes[scene]\n  ctx:clearRect(0, 0, canvas.width, canvas.height)\n  ctx.fillStyle = p[2]\n  ctx:fillRect(0, 0, canvas.width, canvas.height)\n  ctx.fillStyle = p[3]\n  ctx:beginPath()\n  ctx:arc(238, 48, 24, 0, math.pi * 2)\n  ctx:fill()\n  mountain(p[4], -30, 42, 86, 220)\n  mountain(p[4], 154, 63, 268, 370)\n  mountain(p[5], -38, 82, 49, 168)\n  mountain(p[5], 96, 75, 174, 316)\n  ctx.fillStyle = p[5]\n  ctx:fillRect(0, 145, canvas.width, 35)\n  ctx.strokeStyle = p[6]\n  ctx.lineWidth = 2\n  for i = 1, 5 do\n    ctx:beginPath()\n    ctx:moveTo(42 + i * 38, 150 + i)\n    ctx:lineTo(64 + i * 38, 150 + i)\n    ctx:stroke()\n  end\n  ctx.fillStyle = p[6]\n  ctx.font = \"13px sans-serif\"\n  ctx:fillText(p[1], 10, 171)\n  label.textContent = p[1]\nend\nlocal function advance()\n  scene = scene % #palettes + 1\n  draw()\nend\ncanvas:addEventListener(\"click\", function() advance() end)\ndocument:getElementById(\"next-scene\"):addEventListener(\"click\", function() advance() end)\ndraw()"},
runes:{html:`<main class="card">
  <small>AURORA / POLYGLOT</small>
  <h1>Grimorio de runas</h1>
  <p>Abre el libro y deja que Lua despierte una runa.</p>
  <div id="rune">El grimorio duerme</div>
  <button id="summon">Invocar runa</button>
  <p id="count">Invocaciones: 0</p>
</main>`,css:`* { box-sizing: border-box; }
body {
  margin: 0;
  padding: 24px;
  background: #111324;
  color: #f5e5bf;
  font: 16px/1.5 system-ui, sans-serif;
}
.card {
  max-width: 540px;
  margin: auto;
  padding: 25px;
  border: 1px solid #9a784b;
  background: linear-gradient(150deg,#29273e,#181c30);
  border-radius: 16px;
  box-shadow: 0 12px 32px #0006;
}
small { color: #cba86d; letter-spacing: 2px; }
h1 { font-size: 32px; margin: 10px 0; }
p { color: #ddd3e4; }
#rune {
  background: #352d49;
  color: #ffe1a2;
  border-radius: 10px;
  padding: 24px 16px;
  margin: 20px 0;
  text-align: center;
  font-size: 22px;
}
button {
  padding: 12px 18px;
  border: none;
  border-radius: 8px;
  background: #eac485;
  color: #17162a;
  font: inherit;
  cursor: pointer;
  font-weight: bold;
}
button:hover { background: #ffda91; }`,lua:`local runes = {"Luz de la luna", "Llama carmesí", "Estrella de cristal"}
local count = 0
local rune = document:getElementById("rune")
local counter = document:getElementById("count")
rune.textContent = "El grimorio está despierto"
rune:setAttribute("data-ready", "yes")
print("Grimorio listo. Lua 5.4 está ejecutándose.")
document:getElementById("summon"):addEventListener("click", function()
  count = count + 1
  rune.textContent = runes[(count - 1) % #runes + 1]
  counter.textContent = "Invocaciones: " .. count
  print("Runa", count, rune.textContent)
end)`},
counter:{html:`<main>
  <h1>Contador Lua</h1>
  <p id="value">0</p>
  <button id="plus">+1</button>
  <button id="minus">−1</button>
</main>`,css:`body {
  background: #102b32;
  color: #d8fff6;
  font: 20px system-ui;
  padding: 24px;
}

main {
  max-width: 360px;
  margin: auto;
  text-align: center;
}

#value {
  font-size: 64px;
  margin: 20px 0;
}

button {
  background: #61e5c4;
  color: #102b32;
  border: 0;
  padding: 12px 24px;
  margin: 4px;
  border-radius: 8px;
  font: inherit;
  cursor: pointer;
}`,lua:`local n = 0
local value = document:getElementById("value")

local function change(delta)
  n = n + delta
  value.textContent = tostring(n)
  print("Valor:", n)
end

document:getElementById("plus"):addEventListener("click", function()
  change(1)
end)

document:getElementById("minus"):addEventListener("click", function()
  change(-1)
end)

print("Contador preparado")`},
grid:{html:`<h1>Constelaciones</h1>
<p>Haz clic en una tarjeta para descubrir su nombre.</p>

<div class="grid">
  <button id="a">✦</button>
  <button id="b">☾</button>
  <button id="c">✧</button>
  <button id="d">☀</button>
</div>

<p id="message">Elige una estrella</p>`,css:`body {
  background: #191629;
  color: #f2edff;
  font: 18px system-ui;
  padding: 24px;
}

.grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 12px;
  max-width: 480px;
}

button {
  color: #ffdea8;
  font-size: 42px;
  min-height: 100px;
  background: linear-gradient(160deg, #34305e, #272340);
  border: 1px solid #7460af;
  border-radius: 15px;
  cursor: pointer;
}

button:hover {
  border-color: #ffe3b6;
}`,lua:`local names = {
  a = "Estrella polar",
  b = "Luna creciente",
  c = "Estrella de cristal",
  d = "Sol"
}

for id, name in pairs(names) do
  document:getElementById(id):addEventListener("click", function()
    document:getElementById("message").textContent = name
    print(name)
  end)
end
print("Constelaciones listas")`}
};
const languages=Object.keys(fields);
let projectAssets=[];
const assetList=document.getElementById('play-asset-list'),assetStatus=document.getElementById('play-asset-status'),assetInput=document.getElementById('play-asset-files'),assetAdd=document.getElementById('play-asset-add'),assetPrefix=document.getElementById('play-asset-prefix'),assetDialog=document.getElementById('play-asset-dialog');
let pendingAssetRemoval=null,assetUiSignature='';
function assetNotice(message){assetStatus.textContent=message||'';}
function refreshAssets(){
 const busy=running||importing||converting;
 assetAdd.disabled=busy;assetPrefix.disabled=busy;
 const signature=JSON.stringify([busy,projectAssets]);if(signature===assetUiSignature)return;assetUiSignature=signature;
 assetList.replaceChildren();
 for(const a of projectAssets){
  const row=document.createElement('li'),label=document.createElement('code'),size=document.createElement('small'),copy=document.createElement('button'),remove=document.createElement('button');
  const path=assetReference(a.path);label.textContent=path;size.textContent=a.size<1024?a.size+' B':(a.size/1024).toFixed(1)+' KiB';
  copy.type=remove.type='button';copy.className=remove.className='ghost';copy.textContent='Copiar ruta';copy.setAttribute('aria-label','Copiar ruta de '+a.path);remove.textContent='Quitar';remove.setAttribute('aria-label','Quitar '+a.path);remove.disabled=busy;
  copy.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(path);assetNotice('Ruta copiada: '+path);}catch{assetNotice('Copia la ruta visible: '+path);}});
  remove.addEventListener('click',()=>{if(running||importing||converting)return;pendingAssetRemoval={draft:active,path:a.path,sha:a.sha};document.getElementById('play-asset-message').textContent='¿Quitar «'+a.path+'» de este proyecto? Las otras copias conservan sus recursos.';assetDialog.showModal();});
  row.append(label,size,copy,remove);assetList.append(row);
 }
 document.getElementById('play-asset-count').textContent=projectAssets.length+' recurso'+(projectAssets.length===1?'':'s');
}
function assetKeys(){
 // A stale tab must never be the sole authority for deleting immutable bytes.
 // Include the persisted workspace as well as any in-memory edits. If storage
 // is unreadable or has changed since this tab's last save, defer collection.
 try{
  const raw=localStorage.getItem(workspaceKey);
  if(raw===null||raw!==workspaceSnapshot)return null;
  const saved=JSON.parse(raw);
  if(!Array.isArray(saved?.drafts))return null;
  const keys=[];
  for(const d of [...drafts,...saved.drafts])for(const entries of [d?.code?.assets,d?.origin?.code?.assets]){
   if(entries===undefined)continue;
   if(!validAssets(entries))return null;
   for(const entry of entries)keys.push(entry.sha);
  }
  return keys;
 }catch{return null;}
}
async function reclaimAssets(){
 // Without a cross-tab lock, manifests can be removed but physical bytes
 // must be retained rather than risk deleting a newly admitted resource.
 if(!navigator.locks?.request)return;
 try{await withAssetWorkspaceLock(async()=>{const live=assetKeys();if(live!==null)await collectAssets(live);});}
 catch{/* A transient cleanup failure must not delete any draft. */}
}
async function updateAssets(next){
 if(!save())throw Error('No se pudo guardar el borrador actual; los recursos se conservan.');
 const previous=projectAssets,before=drafts.map(d=>({...d})),beforeActive=active;
 projectAssets=cloneAssets(next);
 if(!save()){projectAssets=previous;drafts=before;active=beforeActive;refreshPicker();refreshAssets();throw Error('No se pudo guardar el manifiesto de recursos.');}
 refreshAssets();
}

function normalized(data){const runtime=data.runtime??'plain';return {html:data.html,css:data.css,lua:data.lua??'',javascript:data.javascript??'',language:data.language??'lua',runtime,strategy:data.strategy??(runtime==='plain'?'original':'fidelity'),comparison:data.comparison??null,externalScript:data.externalScript??null,bundle:Array.isArray(data.bundle)?cloneBundle(data.bundle):data.bundle??null,...(validAssets(data.assets??[])&&data.assets?.length?{assets:cloneAssets(data.assets)}:{})};}
function values(){const bundle=currentBundle();return {...Object.fromEntries(languages.map(k=>[k,fields[k].value])),...(bundle?{[projectLanguage]:bundle[isAudioBundle(bundle)?1:0].source}:{}),language:projectLanguage,runtime:projectRuntime,strategy:projectStrategy,comparison:projectComparison,externalScript:projectExternal,bundle,...(projectAssets.length?{assets:cloneAssets(projectAssets)}:{})};}
const validCode=data=>{if(!data||!validAssets(data.assets??[]))return false;const n=normalized(data);return languages.every(k=>typeof n[k]==='string'&&n[k].length<=(k==='javascript'&&n.runtime==='luahost'&&n.strategy==='fidelity'&&n.language==='javascript'?LUA_FIDELITY_RESULT_LIMIT:100000))&&(n.externalScript===null||((n.externalScript==='graphics-demo.js'&&n.comparison==='target/graphics-demo.html')||(n.externalScript==='graphics-webgl.js'&&n.comparison==='target/graphics-webgl.html')||(n.externalScript==='graphics-webgpu.js'&&n.comparison==='target/graphics-webgpu.html')||(n.externalScript==='app.js'&&n.comparison==='target/index.html')||(n.externalScript==='adaptive-player.js'&&['target/media-test/adaptive-dash.html','target/media-test/adaptive-hls.html'].includes(n.comparison)))&&n.language==='javascript'&&n.runtime==='plain'&&n.strategy==='original')&&validBundle(n.bundle)&&(n.bundle===null||n.runtime==='plain'&&n.strategy==='original'&&n[n.language]===n.bundle[isAudioBundle(n.bundle)?1:0].source&&(n.language==='lua'&&n.comparison==='target/lua-polyglot.html'&&n.javascript===''&&n.bundle[0].kind==='lua-inline'||n.language==='javascript'&&((n.comparison==='target/media-test/mse.html'&&!isAudioBundle(n.bundle))||(n.comparison==='target/media-test/audio.html'&&isAudioBundle(n.bundle)))&&n.lua===''&&n.bundle[0].kind==='js-external'))&&(n.comparison===null||typeof n.comparison==='string'&&comparisonPath.test(n.comparison))&&['lua','javascript'].includes(n.language)&&((n.runtime==='plain'&&['original','readable'].includes(n.strategy))||(n.strategy==='fidelity'&&(n.language==='lua'?['jsrt','jsrt-async','jsrt-binary','jsrt-async-binary'].includes(n.runtime):n.runtime==='luahost')));};
const sameCode=(a,b)=>{
  if(!a||!b)return false;
  const x=normalized(a),y=normalized(b);
  return [...languages,'language','runtime','strategy','comparison','externalScript'].every(k=>x[k]===y[k])&&
    JSON.stringify(x.bundle)===JSON.stringify(y.bundle)&&JSON.stringify(x.assets)===JSON.stringify(y.assets);
};
const ownExample=id=>Object.prototype.hasOwnProperty.call(examples,id);
let drafts=[];
// Last state observed/committed by this tab. Never overwrite a newer workspace
// (including one from a Playground tab that has already closed).
let workspaceSnapshot;
let active='runes';
let switching=false;
let draftsGroup=null;
const deleteDraftButton=document.getElementById('play-delete-draft'),cleanDraftsButton=document.getElementById('play-clean-drafts');
const draftDialog=document.getElementById('play-draft-dialog'),draftMessage=document.getElementById('play-draft-message'),draftStatus=document.getElementById('play-draft-status');
let pendingDraftRemoval=null;
function draftNotice(message){draftStatus.hidden=!message;draftStatus.textContent=message||''}
function duplicateDraftIds(){
  const groups=new Map();
  for(const draft of drafts){
    if(!['readable','fidelity'].includes(draft.code?.strategy))continue;
    // A known original is part of Fidelity's identity. Do not collapse a
    // legacy copy into another whose source is different or unverified.
    if(draft.origin&&(!validCode(draft.origin.code)||normalized(draft.origin.code).runtime!=='plain'))continue;
    const key=JSON.stringify([normalized(draft.code),draft.origin?normalized(draft.origin.code):null]);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(draft.id);
  }
  return [...groups.values()].flatMap(ids=>{
    const keep=ids.includes(active)?active:ids[0];
    return ids.filter(id=>id!==keep);
  });
}
let duplicateCount=0;
function updateDraftActions(){
  const busy=running||importing||converting;
  const selected=drafts.find(d=>d.id===selection.value);
  // No need to serialize generated drafts while all removal actions are disabled.
  if(!busy)duplicateCount=duplicateDraftIds().length;
  deleteDraftButton.disabled=busy||!selected;
  cleanDraftsButton.disabled=busy||!duplicateCount;
  cleanDraftsButton.textContent='Limpiar duplicados'+(duplicateCount?' ('+duplicateCount+')':'');
  const deleteReason=busy?'Espera a que termine la operación actual.':!selected?'Selecciona un borrador; los ejemplos originales no se pueden borrar.':'Eliminar únicamente el borrador seleccionado.';
  const cleanReason=busy?'Espera a que termine la operación actual.':!duplicateCount?'No hay copias convertidas idénticas.':'Conserva una copia de cada resultado idéntico y todas las versiones diferentes.';
  for(const [button,reason] of [[deleteDraftButton,deleteReason],[cleanDraftsButton,cleanReason]]){
    button.title=reason;button.parentElement.title=reason;
  }
}
function confirmDraftRemoval(ids,message){
  if(running||importing||converting||draftDialog.open||!ids.length)return;
  // Keep an exact snapshot of the chosen IDs and code, not an index.
  pendingDraftRemoval=ids.map(id=>({id,code:normalized(drafts.find(d=>d.id===id).code)}));
  draftMessage.textContent=message;
  draftDialog.returnValue='';
  draftDialog.showModal();
}
function applyDraftRemoval(request){
  if(running||importing||converting||!request?.length)return;
  // Confirm only the entries displayed to the user; abort if data changed.
  if(!request.every(({id,code})=>drafts.some(d=>d.id===id&&sameCode(d.code,code)))){
    draftNotice('Los borradores cambiaron; revisa y confirma otra vez.');return;
  }
  // Save current edits, then persist deletion as a transaction. If storage is
  // unavailable, restore the in-memory workspace instead of losing drafts.
  if(!save()){draftNotice('No se pudo guardar el estado actual. No se eliminó ningún borrador.');return;}
  const before=drafts,beforeActive=active,beforeCode=values(),remove=new Set(request.map(x=>x.id)),wasActive=remove.has(active);
  drafts=drafts.filter(d=>!remove.has(d.id));
  if(wasActive){active='runes';setValues(examples[active]);}
  refreshPicker();
  if(!save()){
    drafts=before;active=beforeActive;setValues(beforeCode);refreshPicker();
    draftNotice('No se pudo guardar el cambio. Se conservaron los borradores.');return;
  }
  draftNotice(remove.size===1?'Se eliminó 1 borrador.':'Se eliminaron '+remove.size+' copias idénticas.');
  if(wasActive)void render(false).then(reclaimAssets);else void reclaimAssets();
}


function readStorage(key){
  try{return JSON.parse(localStorage.getItem(key)||'null');}catch{return null;}
}
function activeDraft(){return drafts.find(d=>d.id===active);}
function addDraft(code,label,origin=null){
  // Fork an edited example into a separate slot: do not overwrite another draft.
  const existing=new Set(drafts.map(d=>d.id));
  let number=1;
  while(existing.has('custom-'+number))number++;
  const draft={id:'custom-'+number,code:normalized(code),...(label?{label}: {}),...(origin?{origin}: {})};
  drafts.push(draft);
  return draft;
}
// A Fidelity wrapper is not source code for the other converter. Keep the
// exact plain source snapshot of new conversions, not a mutable draft pointer.
function fidelityOrigin(){
  const origin=activeDraft()?.origin;
  if(!origin||typeof origin.label!=='string'||!validCode(origin.code)||normalized(origin.code).runtime!=='plain')return null;
  return {label:origin.label.slice(0,160),code:normalized(origin.code)};
}
function conversionLabel(label){
  // Only display names are normalized, never used as proof of source identity.
  return (label||'Proyecto').replace(/(?: · (?:JS|Lua) (?:legible|convertido))+$/u,'').slice(0,160)||'Proyecto';
}
function saveConvertedDraft(code,label,source){
  // Byte-equivalent generated results need only one slot. An edited draft
  // differs under sameCode and is never overwritten or automatically deleted.
  const origin=code.strategy==='fidelity'?{label,code:normalized(source)}:null;
  const found=drafts.find(d=>d.code.strategy===code.strategy&&sameCode(d.code,code)&&
    (!origin||!d.origin||validCode(d.origin.code)&&sameCode(d.origin.code,origin.code)));
  if(found){
    // Exact regeneration establishes provenance for a formerly legacy copy.
    if(origin&&!found.origin)found.origin=origin;
    return found;
  }
  return addDraft(code,label+' · '+(code.language==='lua'?'Lua':'JS')+(code.strategy==='readable'?' legible':' convertido'),origin);
}
function refreshPicker(){
  if(!draftsGroup){
    draftsGroup=document.createElement('optgroup');
    draftsGroup.label='Tus borradores';
    selection.prepend(draftsGroup);
  }
  draftsGroup.replaceChildren();
  for(const draft of drafts){
    const option=document.createElement('option');
    option.value=draft.id;
    const number=draft.id.slice('custom-'.length);
    option.textContent=typeof draft.label==='string'&&draft.label?draft.label:(number==='1'?'Mi código':'Mi código '+number);
    draftsGroup.append(option);
  }
  if(!drafts.length){
    const option=document.createElement('option');
    option.value='custom-new';
    option.textContent='Mi código (nuevo)';
    draftsGroup.append(option);
  }
  selection.value=active;updateDraftActions();
}
function restore(){
  let workspace=null;
  try{workspaceSnapshot=localStorage.getItem(workspaceKey);workspace=JSON.parse(workspaceSnapshot||'null');}catch{workspaceSnapshot=undefined;}
  if(workspace&&Array.isArray(workspace.drafts)){
    const ids=new Set();
    drafts=workspace.drafts.filter(d=>{
      if(!d||!/^custom-[1-9][0-9]*$/.test(d.id)||ids.has(d.id)||!validCode(d.code))return false;
      ids.add(d.id);
      return true;
    });
    active=typeof workspace.active==='string'&&(ownExample(workspace.active)||ids.has(workspace.active))?workspace.active:'runes';
    return activeDraft()?.code||examples[active];
  }
  // Older releases saved just one mutable draft. Migrate it without deleting
  // or altering its original storage entry.
  const legacy=readStorage(legacyStorageKey);
  if(validCode(legacy)){
    const example=Object.keys(examples).find(id=>sameCode(legacy,examples[id]));
    if(example)active=example;
    else active=addDraft(legacy).id;
    return legacy;
  }
  return examples.runes;
}
function save(){
  const code=values();
  if(activeDraft())activeDraft().code=code;
  else if(!ownExample(active)||!sameCode(code,examples[active])){
    active=addDraft(code).id;
    refreshPicker();
  }
  try{
    if(localStorage.getItem(workspaceKey)!==workspaceSnapshot){draftNotice('El espacio de borradores cambió en otra pestaña. Recarga para conservar esos cambios; tus ediciones actuales siguen en memoria.');return false;}
    const next=JSON.stringify({active,drafts});if(next!==workspaceSnapshot){localStorage.setItem(workspaceKey,next);workspaceSnapshot=next;}return true;
  }catch{return false;}
}
function updateProjectControls(){
  languageSelect.value=projectLanguage;
  for(const lang of ['lua','javascript'])document.getElementById('play-tab-'+lang).hidden=lang!==projectLanguage;
  const busy=converting||running||importing;
  const wrapped=projectRuntime!=='plain',origin=wrapped?fidelityOrigin():null;
  const targetLanguage=(origin?.code.language??projectLanguage)==='lua'?'JavaScript':'Lua';
  const disabledReason=busy?'Espera a que termine la operación actual.':wrapped&&!origin?'Esta copia de Fidelidad depende de un adaptador y no conserva una fuente original verificable. Selecciona y carga el proyecto original para elegir otro modo.':'';
  convertButton.textContent=(wrapped?'Convertir original a ':'Convertir a ')+targetLanguage;
  if(wrapped&&!origin)convertButton.textContent='Convertir original';
  if(converting)convertButton.textContent=conversionJob?.committed?'Copia lista…':conversionJob?.phase==='commit'?'Preparando copia…':'Convirtiendo…';
  convertButton.dataset.converting=String(converting);
  convertButton.setAttribute('aria-busy',String(converting));
  cancelConvertButton.hidden=!converting||!!conversionJob?.committed;
  cancelConvertButton.disabled=!converting||!!conversionJob?.committed;
  convertButton.disabled=!!disabledReason;
  strategySelect.disabled=!!disabledReason;bundleFile.disabled=busy;
  // Disabled controls may not receive pointer events, so expose the reason on
  // their enclosing label/field as well as through the persistent status note.
  strategySelect.title=disabledReason;
  strategySelect.parentElement.title=disabledReason;
  convertButton.title=disabledReason;
  convertNote.dataset.blocked=String(!!disabledReason);updateDraftActions();
  const hint=strategySelect.value==='readable'?'Legible: código directo sin adaptador oculto; añade ayudas semánticas visibles al final cuando Lua y JS difieren. Si no se puede convertir, conserva el original.':'Fidelidad: lógica, DOM básico, Canvas 2D y JS→Lua async/timers/fetch limitado, con adaptador. Las APIs no admitidas generan un diagnóstico.';
  const explicitHelpers=projectStrategy==='readable'&&projectLanguage==='javascript'&&fields.javascript.value.includes('// Seis tonos · ayudas semánticas explícitas:');
  const note=explicitHelpers?'Copia legible · programa editable primero; ayudas semánticas explícitas de Lua al final, sin adaptador oculto.':projectRuntime!=='plain'?('Código de fidelidad · necesita '+(projectRuntime==='jsrt-async-binary'?'JSRT Lua async/binario':projectRuntime==='jsrt-binary'?'JSRT Lua binario':projectRuntime==='jsrt-async'?'JSRT Lua async':projectRuntime==='jsrt'?'JSRT Lua':'LuaHost JS')+' (incluido al ejecutar/exportar).'):projectStrategy==='readable'?(strategySelect.value==='readable'?'Copia legible · código directo sin adaptador. Si una reconversión no se puede demostrar, se conserva el original.':'Copia legible · sin adaptador. '+hint):hint;
  const explanation=wrapped?(origin?' Esta copia contiene código generado; elige un modo y convierte su fuente original guardada. Los cambios en la copia actual se conservan.':' '+(disabledReason||'Selecciona y carga el proyecto original para elegir otro modo.')):'';
  refreshAssets();
  const controlsNote=note+explanation+(converting?(conversionJob?.committed?' Copia lista; preparando vista sin scripts.':' Conversión en segundo plano; puedes cancelar o editar el original.'):busy?' Espera a que termine la operación actual.':'');
  if(convertNote.textContent!==controlsNote)convertNote.textContent=controlsNote;
  if(document.querySelector('.play-tabs [aria-selected="true"][hidden]'))setTab(projectLanguage);
}
function setValues(data,preferredTab){
  const n=normalized(data);projectRevision++;
  switching=true;projectLanguage=n.language;projectRuntime=n.runtime;projectStrategy=n.strategy;projectComparison=n.comparison;projectExternal=n.externalScript;projectBundle=cloneBundle(n.bundle);projectAssets=cloneAssets(n.assets??[]);bundleIndex=isAudioBundle(projectBundle)?1:0;
  try{for(const key of languages)fields[key].value=n[key];if(projectBundle)fields[projectLanguage].value=projectBundle[bundleIndex].source;refreshBundleFiles();codeEditor?.replaceAll(preferredTab);if(codeEditor)updateProjectControls();}
  finally{switching=false;}
}
let running=false;
let importing=false;
let boundAssetSignature='[]';
let staticPreview=null,staticPreviewEngine=null,staticPreviewDetach=null,staticPreviewPendingOff=null,staticPreviewEpoch=0,staticPreviewReason='not-rendered';
function clearStaticPreview(reason='cleared'){
  staticPreview=null;staticPreviewEpoch++;
  staticPreviewReason=typeof reason==='string'?reason:'surface-'+reason.type;
  const off=staticPreviewPendingOff;staticPreviewPendingOff=null;if(typeof off==='function')off();
}
function observeStaticPreviewEngine(engine){
  if(staticPreviewEngine===engine)return;
  staticPreviewDetach?.();clearStaticPreview('engine-changed');staticPreviewEngine=engine;
  const off=engine?.on?.('dom-changed',()=>clearStaticPreview('dom-changed'));
  const surface=engine?.canvas,events=['pointerdown','mousedown','keydown','wheel','touchstart'];
  for(const type of events)surface?.addEventListener(type,clearStaticPreview,{passive:true});
  staticPreviewDetach=()=>{if(typeof off==='function')off();for(const type of events)surface?.removeEventListener(type,clearStaticPreview);};
}
function inertPreviewSource(source){
  // Do not reuse stateful media/plugin/canvas documents: an explicit fresh
  // render owns those surfaces. This optimization is only the unchanged,
  // script-disabled static HTML/CSS preview of a conversion.
  return !/<(?:video|audio|canvas|iframe|object|embed)\b/i.test(source);
}
function admitStaticPreview(engine,source,code,signature){
  observeStaticPreviewEngine(engine);
  clearStaticPreview('awaiting-final-paint');
  const epoch=staticPreviewEpoch,doc=engine.document;
  // loadDocument deliberately invalidates style immediately before emitting
  // ready. Record the version only after that actual final recascade/paint,
  // never from a dirty pre-ready snapshot. Interaction invalidates the epoch.
  const admit=()=>{
    if(epoch!==staticPreviewEpoch||engine!==window.__ENGINE__||engine.document!==doc||!engine.ready)return;
    if(engine.dirtyStyle||engine.dirtyLayout||engine.dirtyPaint)return;
    staticPreview={engine,document:doc,source,comparison:code.comparison,signature,styleVersion:engine.styleVersion};
    staticPreviewReason='admitted';
    const off=staticPreviewPendingOff;staticPreviewPendingOff=null;if(typeof off==='function')off();
  };
  if(engine.dirtyStyle||engine.dirtyLayout||engine.dirtyPaint)staticPreviewPendingOff=engine.on('painted',admit);
  else admit();
}
function previewReuseReason(engine,source,code,signature){
  if(!staticPreview)return staticPreviewReason;
  if(staticPreview.engine!==engine||staticPreview.document!==engine?.document)return 'document-changed';
  if(staticPreview.source!==source||staticPreview.comparison!==code.comparison||staticPreview.signature!==signature)return 'source-or-assets-changed';
  if(staticPreview.styleVersion!==engine.styleVersion)return 'style-revision-changed';
  if(!engine.ready||engine.loadError||engine.dirtyStyle||engine.dirtyLayout)return 'document-not-settled';
  if(engine.pageScripting.javascript||engine.pageScripting.lua||engine.scriptRuntime||engine.luaRuntime)return 'guest-runtime-active';
  if(engine.focusedElement||engine.inspectMode||engine.highlightElement||engine.rootScroll.x!==0||engine.rootScroll.y!==0)return 'interactive-preview';
  return 'exact-static-match';
}
const asset=name=>{const url=new URL(name,import.meta.url);url.search=new URL(import.meta.url).search;return url;};
const converterClient=createConverterClient(()=>new Worker(asset('pages-converter-worker.js'),{type:'module'}));
// Give the host a real paint opportunity before main-thread draft/editor
// admission. Conversion CPU is still in the dedicated worker.
function paintOpportunity(){
  return new Promise(resolve=>{
    let done=false;const finish=()=>{if(done)return;done=true;clearTimeout(timer);resolve();};
    const timer=setTimeout(finish,100);
    requestAnimationFrame(()=>requestAnimationFrame(finish));
  });
}
function workspaceChanged(){
  try{return localStorage.getItem(workspaceKey)!==workspaceSnapshot;}catch{return false;}
}
function cancelConversion(message='Conversión cancelada. Original intacto.'){
  if(!conversionJob||conversionJob.committed)return false;
  conversionJob=null;converting=false;
  converterClient.cancel(message);
  runButton.disabled=false;languageSelect.disabled=false;updateProjectControls();
  state.textContent=message;
  return true;
}
cancelConvertButton.addEventListener('click',()=>{if(cancelConversion())convertButton.focus();});
window.addEventListener('pagehide',()=>{cancelConversion();converterClient.dispose();clearStaticPreview();});
async function compose(execute=true,code=values()) {
  const {html,css,language,runtime}=code,script=code[language];
  if(/<\/style\b/i.test(css)||/<\/script\b/i.test(script))throw new Error('No incluyas etiquetas de cierre </style> o </script> en CSS o scripts.');
  if(html.length+css.length+(code.bundle?code.bundle.reduce((n,e,i)=>n+(isAudioBundle(code.bundle)&&i===0?0:e.source.length),0):script.length)>250000)throw new Error('El documento excede el límite del laboratorio.');
  const scriptTag=s=>'<script'+(language==='lua'?' type="text/lua"':'')+'>'+s+'\n</script>';
  let scripts='',prelude='';
  if(code.bundle){
    if(!validBundle(code.bundle)||/<script\b|\bon[a-z]+\s*=/i.test(html)||code.bundle.some(e=>/<\/script\b/i.test(e.source)))throw new Error('Fuentes del proyecto de varios scripts inválidas.');
    let result=html;
    if(css.trim()){const head=result.toLowerCase().indexOf('</head>'),end=head>=0?head:result.indexOf(code.bundle[0].slot);if(end<0)throw new Error('Falta posición para añadir CSS.');result=result.slice(0,end)+'<style>\n'+css+'\n</style>'+result.slice(end);}
    for(const e of code.bundle){if(result.split(e.slot).length!==2)throw new Error('Falta una posición original de script.');const tag=e.kind==='js-external'?'<script src="'+e.path+'"></script>':e.kind==='js-inline'?'<script>'+e.source+'</script>':e.kind==='lua-inline'?'<script type="text/lua">'+e.source+'</script>':e.kind==='lua-module'?'<script type="text/lua-module" src="'+e.path+'"></script>':'<script type="text/lua" src="'+e.path+'" defer></script>';result=result.replace(e.slot,()=>execute?tag:'');}
    return result;
  }
  if(execute){
    if(runtime!=='plain'){
      const response=await fetch(asset('pages-converter-guest.'+(runtime==='jsrt-async-binary'?'async-binary.lua':runtime==='jsrt-binary'?'binary.lua':runtime==='jsrt-async'?'async.lua':runtime==='jsrt'?'lua':'js')));
      if(!response.ok)throw new Error('No se pudo cargar el adaptador de conversión.');
      prelude=await response.text();
      if(prelude.length>500000||/<\/script\b/i.test(prelude))throw new Error('Adaptador de conversión inválido.');
    }
    scripts=code.externalScript?'<script src="'+code.externalScript+'"></script>':scriptTag(prelude?prelude+'\n'+script:script);
  }
  if(code.comparison){
    // Source-copy script insertion stays at the exact original script position.
    if(!comparisonPath.test(code.comparison)||html.split(comparisonSlot).length!==2||/<script\b|\bon[a-z]+\s*=/i.test(html))throw new Error('La copia requiere la única posición del script original y HTML sin otros scripts ni eventos inline.');
    let result=html;
    if(css.trim()){
      const headEnd=result.toLowerCase().indexOf('</head>'),bodyStart=result.toLowerCase().indexOf('<body');
      const insert=headEnd>=0?headEnd:bodyStart>=0?bodyStart:result.indexOf(comparisonSlot);
      if(insert<0)throw new Error('No se encontró head ni body para añadir CSS.');
      result=result.slice(0,insert)+'<style>\n'+css+'\n</style>'+result.slice(insert);
    }
    return result.replace(comparisonSlot,()=>scripts);
  }
  if(/^\s*(?:<!doctype\s+html|<html\b)/i.test(html)){
    const headEnd=html.toLowerCase().lastIndexOf('</head>'),bodyEnd=html.toLowerCase().lastIndexOf('</body>');
    if(headEnd<0||bodyEnd<headEnd)throw new Error('El documento HTML completo debe incluir head y body.');
    return html.slice(0,headEnd)+'<style>\n'+css+'\n</style>'+html.slice(headEnd,bodyEnd)+scripts+html.slice(bodyEnd);
  }
  return '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>\n'+css+'\n</style></head><body>\n'+html+scripts+'</body></html>';
}
async function render(execute,prepared=null){
  if(running||importing||converting||typeof window.__auroraRunPlayground!=='function')return;
  running=true;runButton.disabled=true;languageSelect.disabled=true;updateProjectControls();
  state.dataset.previewReused='false';state.dataset.previewReuseReason='normal-render';if(execute)clearStaticPreview('execute');
  state.textContent=execute?'Ejecutando…':'Preparando vista sin scripts…';const persisted=prepared?prepared.persisted:save(),code=prepared?prepared.code:values();
  try{
    const signature=JSON.stringify(code.assets??[]);
    // Retire the preceding guest before binding a different project's bytes.
    // Otherwise a late fetch callback in the old document could see the new manifest.
    if(signature!==boundAssetSignature){clearStaticPreview('assets-changed');await window.__auroraRunPlayground('<!doctype html><html><head></head><body></body></html>','static');}
    await bindAssets(code.assets??[]);boundAssetSignature=signature;
    if(execute&&isAudioBundle(code.bundle)){
      const fixture=await fetch(new URL(code.bundle[0].path,new URL(code.comparison,location.href)),{cache:'no-cache'});
      if(!fixture.ok||await fixture.text()!==code.bundle[0].source)throw new Error('El fixture de audio original cambió; vuelve a cargar el proyecto de comparación.');
    }
    const source=await compose(execute,code);
    const overrides=execute&&code.bundle&&code.language==='lua'?Object.fromEntries(code.bundle.filter(e=>e.path).map(e=>[e.path,e.source])):null;
    const jsOverrides=execute&&code.bundle&&code.language==='javascript'&&!isAudioBundle(code.bundle)?Object.fromEntries(code.bundle.filter(e=>e.path).map(e=>[e.path,e.source])):execute&&code.externalScript?{[code.externalScript]:code.javascript}:null;
    const engine=window.__ENGINE__;observeStaticPreviewEngine(engine);
    const reuseReason=!prepared||execute?'normal-render':!inertPreviewSource(source)?'stateful-document':previewReuseReason(engine,source,code,signature);
    const reused=reuseReason==='exact-static-match';state.dataset.previewReuseReason=reuseReason;
    if(!reused)await window.__auroraRunPlayground(source,execute?code.language:'static',code.comparison,overrides,jsOverrides);
    state.dataset.previewReused=String(reused);
    const currentEngine=window.__ENGINE__;
    const errors=currentEngine?.consoleEntries?.filter(entry=>entry.level==='error').length||0;
    if(!execute&&!errors&&currentEngine?.ready&&!currentEngine.pageScripting.javascript&&!currentEngine.pageScripting.lua&&inertPreviewSource(source)){
      admitStaticPreview(currentEngine,source,code,signature);
    }else clearStaticPreview('not-static-or-stateful');
    state.textContent=errors?'Consulta la consola':!execute?('Vista sin scripts · pulsa Ejecutar'+(persisted?'':' · borrador en memoria')):persisted?'Listo · '+(code.language==='lua'?'Lua':'JavaScript'):'Listo · borradores en memoria';
  }catch(error){state.textContent=error.message||'Error';}
  finally{running=false;runButton.disabled=false;languageSelect.disabled=false;updateProjectControls();}
}
const run=()=>render(true);
const loadPreview=()=>render(!projectAssets.length&&projectLanguage==='lua'&&projectRuntime==='plain'&&projectStrategy!=='readable'&&projectComparison===null);
function conversionPreflight(source,strategy){
  if(source.bundle&&strategy!=='fidelity')return source.language==='javascript'?'Los objetos multimedia y bytes exactos aún requieren Fidelidad. Original intacto.':'El módulo y task.wait aún requieren Fidelidad. Original intacto.';
  if(/<script\b|\bon[a-z]+\s*=/i.test(source.html))return 'La conversión requiere HTML sin scripts ni atributos de eventos.';
  return '';
}
async function convertProject(){
  if(running||importing||converting)return;
  const origin=projectRuntime!=='plain'?fidelityOrigin():null;
  if(projectRuntime!=='plain'&&!origin){state.textContent='Selecciona y carga el proyecto original para elegir otro modo. La copia de Fidelidad se conserva.';return;}
  // Cheap deterministic refusals remain synchronous; they never admit a
  // worker, flash a loading state or mutate a converted draft.
  const initial=values(),strategy=strategySelect.value;
  const refusal=conversionPreflight(origin?{...origin.code,assets:initial.assets}:initial,strategy);
  if(refusal){save();state.textContent=refusal;return;}
  const job={revision:projectRevision,strategy,phase:'worker',committed:false};
  conversionJob=job;converting=true;
  const owns=()=>conversionJob===job;
  const currentRevision=()=>owns()&&projectRevision===job.revision;
  runButton.disabled=true;languageSelect.disabled=true;state.textContent='Convirtiendo…';updateProjectControls();
  let prepared=null;
  try{
    await paintOpportunity();
    if(!currentRevision())return;
    save();
    if(workspaceChanged())throw new Error('El espacio de borradores cambió en otra pestaña; original intacto.');
    const current=values(),source=origin?{...origin.code,assets:current.assets}:current,slot=active,requestedStrategy=job.strategy;
    if(!sameCode(initial,current))throw new Error('El proyecto cambió durante la conversión; vuelve a intentarlo.');
    const sourceLabel=conversionLabel(origin?.label||Array.from(selection.options).find(o=>o.value===slot)?.textContent);
    const lateRefusal=conversionPreflight(source,requestedStrategy);if(lateRefusal)throw new Error(lateRefusal);
    const result=await converterClient.request({...(source.bundle?{[source.language==='javascript'?'jsBundle':'luaBundle']:source.bundle.map(({slot,...entry})=>entry)}:{source:source[source.language]}),from:source.language,strategy:requestedStrategy});
    if(!currentRevision())return;
    if(!result?.ok)throw new Error(result?.message||'No se pudo convertir.');
    if(active!==slot||!sameCode(values(),current))throw new Error('El proyecto cambió durante la conversión; vuelve a intentarlo.');
    if(workspaceChanged())throw new Error('El espacio de borradores cambió en otra pestaña; original intacto.');
    const language=source.language==='lua'?'javascript':'lua';
    const expectedRuntimes=requestedStrategy==='readable'?['plain']:language==='lua'?(source.bundle&&source.language==='javascript'?['seis-js-lua-binary-v1','seis-js-lua-async-binary-v1']:['seis-js-lua-v1','seis-js-lua-async-v1','seis-js-lua-binary-v1','seis-js-lua-async-binary-v1']):['seis-lua-js-v1'];
    if(result.strategy!==requestedStrategy||result.language!==language||!expectedRuntimes.includes(result.runtime)||typeof result.code!=='string')throw new Error('Respuesta inesperada del conversor; original intacto.');
    const runtime=requestedStrategy==='readable'?'plain':language==='lua'?(result.runtime==='seis-js-lua-async-binary-v1'?'jsrt-async-binary':result.runtime==='seis-js-lua-binary-v1'?'jsrt-binary':result.runtime==='seis-js-lua-async-v1'?'jsrt-async':'jsrt'):'luahost';
    const code={html:singleSlotHtml(source),css:source.css,lua:'',javascript:'',language,runtime,strategy:requestedStrategy,comparison:source.comparison,assets:source.assets,[language]:result.code};
    if(!validCode(code))throw new Error('Código generado excede el límite del editor.');
    job.phase='commit';state.textContent='Preparando copia…';updateProjectControls();
    await paintOpportunity();
    if(!currentRevision())return;
    if(active!==slot||!sameCode(values(),current)||workspaceChanged())throw new Error('El proyecto o los borradores cambiaron durante la conversión; original intacto.');
    // A saved source and result are distinct slots. A cross-tab conflict after
    // the final comparison rolls back the tentative in-memory admission.
    const previousDrafts=drafts.map(d=>({...d}));
    active=saveConvertedDraft(code,sourceLabel,source).id;
    setValues(code,language);refreshPicker();const persisted=save();
    if(!persisted&&workspaceChanged()){
      drafts=previousDrafts;active=slot;setValues(current,current.language);refreshPicker();setTab(current.language,true);
      throw new Error('El espacio de borradores cambió en otra pestaña; original intacto.');
    }
    job.committed=true;job.committedRevision=projectRevision;setTab(language,true);updateProjectControls();
    prepared={code:normalized(code),persisted};
    state.textContent=(persisted?'Copia convertida':'Copia convertida en memoria')+' · pulsa Ejecutar';
    // Let the committed editor/status paint before the script-disabled preview.
    await paintOpportunity();
  }catch(error){if(owns())state.textContent=error.message||'Error de conversión';}
  finally{
    if(owns()){
      conversionJob=null;converting=false;
      if(prepared&&typeof window.__auroraRunPlayground==='function')await render(false,projectRevision===job.committedRevision?prepared:null);
      else {runButton.disabled=false;languageSelect.disabled=false;updateProjectControls();}
    }
  }
}
languageSelect.addEventListener('change',()=>{
  if(running||importing||converting){languageSelect.value=projectLanguage;return;}
  const target=languageSelect.value;if(target===projectLanguage)return;
  save();const old=values();let nextHtml;try{nextHtml=singleSlotHtml(old);}catch(error){languageSelect.value=projectLanguage;state.textContent=error.message;return;}
  active=addDraft({html:nextHtml,css:old.css,lua:'',javascript:'',language:target,runtime:'plain',comparison:old.comparison,assets:old.assets},'Proyecto '+(target==='lua'?'Lua':'JavaScript')).id;
  setValues(activeDraft().code);refreshPicker();save();setTab(target,true);void render(false);
});
bundleFile.addEventListener('change',()=>{if(!projectBundle||running||importing||converting){bundleFile.value=String(bundleIndex);return;}const next=Number(bundleFile.value);if(!Number.isInteger(next)||!projectBundle[next]||isAudioBundle(projectBundle)&&next===0){bundleFile.value=String(bundleIndex);return;}projectBundle[bundleIndex].source=fields[projectLanguage].value;bundleIndex=next;fields[projectLanguage].value=projectBundle[next].source;codeEditor?.replaceAll();setTab(projectLanguage,true);save();});
strategySelect.addEventListener('change',updateProjectControls);
convertButton.addEventListener('click',convertProject);
function setTab(lang,focus=false){
  if(!fields[lang]||document.getElementById('play-tab-'+lang).hidden) return;
  for(const button of document.querySelectorAll('.play-tabs [data-language]')){
    const active=button.dataset.language===lang;
    button.setAttribute('aria-selected',String(active));
    button.tabIndex=active?0:-1;
    fields[button.dataset.language].hidden=true;
  }
  codeEditor?.select(lang,focus);
}
const tabs=[...document.querySelectorAll('.play-tabs [data-language]')];
for(const button of tabs){button.addEventListener('click',()=>setTab(button.dataset.language,true));button.addEventListener('keydown',event=>{const visible=tabs.filter(t=>!t.hidden),index=visible.indexOf(button),next=event.key==='ArrowLeft'?(index+visible.length-1)%visible.length:event.key==='ArrowRight'?(index+1)%visible.length:event.key==='Home'?0:event.key==='End'?visible.length-1:-1;if(next>=0){event.preventDefault();setTab(visible[next].dataset.language);visible[next].focus();}});}
const changed=()=>{
  if(switching)return;
  projectRevision++;
  const cancelled=cancelConversion('Conversión cancelada por cambios en el proyecto.');
  const persisted=save();
  state.textContent=(cancelled?'Conversión cancelada · ':'')+(persisted?'Borrador guardado':'Borrador en memoria');
};
for(const [lang,field] of Object.entries(fields))field.addEventListener('input',()=>{if(!codeEditor?.syncField(lang))changed();});
document.addEventListener('keydown',event=>{if((event.ctrlKey||event.metaKey)&&event.key==='Enter'){event.preventDefault();void run();}});
runButton.addEventListener('click',run);
selection.addEventListener('change',updateDraftActions);
deleteDraftButton.addEventListener('click',()=>{
  const selected=drafts.find(d=>d.id===selection.value);
  if(!selected)return;
  const label=selected.label||('Mi código '+selected.id.slice('custom-'.length));
  confirmDraftRemoval([selected.id],'¿Eliminar «'+label+'»? Se borrará este borrador local. Los demás proyectos y ejemplos se conservan.');
});
cleanDraftsButton.addEventListener('click',()=>{
  const ids=duplicateDraftIds();
  confirmDraftRemoval(ids,'¿Eliminar '+ids.length+' copias convertidas idénticas? Se conserva una de cada grupo, el borrador activo y todas las versiones distintas.');
});
// Native dialog close events are queued. Capture the submitter and its
// request synchronously so an earlier Cancel cannot consume a reopened dialog.
draftDialog.querySelector('form').addEventListener('submit',event=>{
  event.preventDefault();
  if(!draftDialog.open)return;
  const accepted=event.submitter?.value==='delete',request=pendingDraftRemoval;
  pendingDraftRemoval=null;
  draftDialog.close(accepted?'delete':'cancel');
  if(accepted)applyDraftRemoval(request);
});
draftDialog.addEventListener('cancel',()=>{pendingDraftRemoval=null;});
draftDialog.addEventListener('close',()=>{
  if(!draftDialog.open){pendingDraftRemoval=null;draftDialog.returnValue='';}
});
window.addEventListener('storage',event=>{if(event.storageArea===localStorage&&(event.key===workspaceKey||event.key===null)&&event.newValue!==workspaceSnapshot){cancelConversion('Conversión cancelada: los borradores cambiaron en otra pestaña.');draftNotice('El espacio de borradores cambió en otra pestaña. Recarga antes de guardar; tus ediciones actuales siguen en memoria.');}});
document.getElementById('play-load-example').addEventListener('click',()=>{
  if(running||importing||conversionJob?.committed)return;
  cancelConversion('Conversión cancelada al cambiar de proyecto.');
  const requested=selection.value;
  // Save the active slot before opening another. Failed persistent storage
  // never discards the in-memory draft.
  save();
  if(requested==='custom-new'){
    active=addDraft({html:'<main>\n  <h1>Mi página</h1>\n</main>',css:'',lua:''}).id;
  }else if(ownExample(requested)||drafts.some(d=>d.id===requested))active=requested;
  else return;
  setValues(activeDraft()?.code||examples[active]);
  refreshPicker();
  save();
  void loadPreview();
});

const importInput=document.getElementById('play-import-files');
const importButton=document.getElementById('play-import');
const importZone=document.getElementById('play-editor');
async function importFiles(files){
  if(running||importing||converting){state.textContent='Espera a que termine la operación actual.';return;}
  importing=true;importButton.disabled=true;runButton.disabled=true;languageSelect.disabled=true;updateProjectControls();
  state.textContent='Importando…';
  try{
    const project=await importPlaygroundFiles(files);
    save();
    active=addDraft(project.code,project.label).id;
    setValues(project.code);
    refreshPicker();
    const saved=save();
    state.textContent=(saved?'Proyecto importado':'Proyecto en memoria')+' · pulsa Ejecutar';
    document.getElementById('play-import-note').textContent=project.warning||'Proyecto listo. Los archivos HTML, CSS y Lua están en sus editores.';
  }catch(error){state.textContent=error.message||'No se pudo importar el proyecto';document.getElementById('play-import-note').textContent=state.textContent;}
  finally{importing=false;importButton.disabled=false;runButton.disabled=false;importInput.value='';languageSelect.disabled=false;updateProjectControls();}
}
assetAdd.addEventListener('click',()=>assetInput.click());
assetInput.addEventListener('change',async()=>{
 if(running||importing||converting)return;
 importing=true;runButton.disabled=true;state.textContent='Guardando recursos…';updateProjectControls();assetNotice('Guardando recursos…');
 try{await withAssetWorkspaceLock(async()=>{if(!save())throw Error('No se pudo guardar el borrador actual; los recursos se conservan.');const next=await addAssets(assetInput.files,projectAssets,assetPrefix.value);await updateAssets(next);});assetNotice('Recursos añadidos. Usa la ruta en HTML, CSS o scripts. Pulsa Ejecutar para activar los scripts.');}
 catch(e){assetNotice(e.message||'No se pudieron guardar los recursos.');}
 finally{assetInput.value='';importing=false;runButton.disabled=false;updateProjectControls();}
 await render(false);await reclaimAssets();
});
assetDialog.querySelector('form').addEventListener('submit',async e=>{
 e.preventDefault();const request=pendingAssetRemoval;pendingAssetRemoval=null;assetDialog.close();
 if(e.submitter?.value!=='remove'||!request||running||importing||converting)return;
 if(active!==request.draft||!projectAssets.some(a=>a.path===request.path&&a.sha===request.sha)){assetNotice('El proyecto cambió; confirma otra vez.');return;}
 importing=true;runButton.disabled=true;state.textContent='Quitando recurso…';updateProjectControls();
 try{await withAssetWorkspaceLock(()=>updateAssets(projectAssets.filter(a=>a.path!==request.path)));assetNotice('Recurso quitado del borrador.');}
 catch(e){assetNotice(e.message);}
 finally{importing=false;runButton.disabled=false;updateProjectControls();}
 await render(false);await reclaimAssets();
});
assetDialog.addEventListener('cancel',()=>{pendingAssetRemoval=null;});
importButton.addEventListener('click',()=>importInput.click());
importInput.addEventListener('change',()=>void importFiles(importInput.files));
const hasFiles=event=>Array.from(event.dataTransfer?.types||[]).includes('Files');
document.addEventListener('dragover',event=>{
  if(!hasFiles(event))return;
  event.preventDefault();event.dataTransfer.dropEffect='copy';importZone.classList.add('play-import-drag');
});
document.addEventListener('dragleave',event=>{
  if(!event.relatedTarget)importZone.classList.remove('play-import-drag');
});
document.addEventListener('drop',event=>{
  if(!hasFiles(event))return;
  event.preventDefault();event.stopPropagation();importZone.classList.remove('play-import-drag');
  void importFiles(event.dataTransfer.files);
},true);

document.getElementById('play-fit').addEventListener('click',()=>{
  window.__auroraFitPlayground?.();
});
document.getElementById('play-export').addEventListener('click',async()=>{
  try {
    if(projectAssets.length)throw new Error('Este proyecto tiene recursos locales: exportar solo el HTML perdería sus archivos.');
    if(projectBundle||projectExternal)throw new Error('El proyecto tiene archivos externos editables. Convierte la copia antes de exportar un único HTML.');
    const url=URL.createObjectURL(new Blob([await compose()],{type:'text/html'}));
    const a=document.createElement('a');a.href=url;a.download='aurora-playground.html';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }catch(error){state.textContent=error.message;}
});
setValues(restore());
refreshPicker();
save();
codeEditor=setupCodeEditor({mount:document.getElementById('play-code-editor'),fields,onChange:changed,onRun:()=>void run()});
updateProjectControls();setTab('html');
window.__auroraFocusLuaLine=line=>{setTab('lua',true);codeEditor?.gotoLine(line);};
async function start(){
  const requested=new URL(location.href).searchParams.get('comparison');
  if(requested===null){await loadPreview();return;}
  // The query only selects an exact manifest entry. It never supplies a URL
  // to fetch source from. All source bytes came from the current build.
  const note=document.getElementById('play-comparison-note');
  note.hidden=false;note.textContent='Consultando el inventario de la página de comparación…';
  if(requested.length>200){note.textContent='Página de comparación no encontrada.';await render(false);return;}
  try{
    const response=await fetch(asset('pages-comparison-projects.json'),{credentials:'same-origin'});
    if(!response.ok)throw Error('No se pudo leer el inventario de las páginas.');
    const manifest=await response.json();
    if(manifest.schema!==1||!Array.isArray(manifest.entries))throw Error('Inventario inválido.');
    const entry=manifest.entries.find(row=>row.path===requested);
    if(!entry)throw Error('La página no pertenece al inventario de esta versión.');
    const detail=entry.scripts.map(item=>item.kind+(item.src?' · '+item.src:' · inline')).join('; ');
    note.textContent=entry.label+' · '+entry.note+(detail?' Scripts: '+detail:'');
    if(entry.status!=='copy'||!entry.project){await render(false);return;}
    const code=entry.project;
    if(code.comparison!==entry.path||!validCode(code)||(code.bundle?code.bundle.some(e=>code.html.split(e.slot).length!==2):code.html.split(comparisonSlot).length!==2))throw Error('El origen de la copia no pudo validarse.');
    // Reopen an existing unmodified imported source rather than creating a
    // duplicate on reload. Copies with local edits stay independent.
    save();
    const old=drafts.find(d=>sameCode(d.code,code));
    active=(old||addDraft(code,entry.label+' · Comparación original')).id;
    setValues(activeDraft().code);refreshPicker();save();setTab(code.language);
    const current=new URL(location.href);current.searchParams.delete('comparison');history.replaceState(null,'',current);
    await render(false);
  }catch(error){note.textContent=error.message||'No se pudo abrir la página.';await render(false);}
}
if(typeof window.__auroraRunPlayground==='function')start();
else window.addEventListener('aurora-playground-ready',start,{once:true});
