import { setupCodeEditor } from './pages-editor.js';
import { importPlaygroundFiles } from './pages-import.js';
import { clavopolis } from './pages-clavopolis.js';
import { pollito } from './pages-pollito.js';
import { buscaminas } from './pages-buscaminas.js';
import { sunnyCluck } from './pages-sunny-cluck.js';
// Editor host UI only. All document rendering and Lua execution is performed by Aurora.
const fields={html:document.getElementById('play-html'),css:document.getElementById('play-css'),lua:document.getElementById('play-lua')};
const runButton=document.getElementById('play-run');
const state=document.getElementById('play-state');
const selection=document.getElementById('play-example');
const legacyStorageKey='aurora-playground-draft-v1';
const workspaceKey='aurora-playground-workspace-v2';
let codeEditor=null;
const examples={
clavopolis,
pollito,
buscaminas,
sunnyCluck,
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
function values(){return {html:fields.html.value,css:fields.css.value,lua:fields.lua.value};}
const languages=Object.keys(fields);
const validCode=data=>data&&languages.every(k=>typeof data[k]==='string'&&data[k].length<=100000);
const sameCode=(a,b)=>!!a&&!!b&&languages.every(k=>a[k]===b[k]);
const ownExample=id=>Object.prototype.hasOwnProperty.call(examples,id);
let drafts=[];
let active='runes';
let switching=false;
let draftsGroup=null;

function readStorage(key){
  try{return JSON.parse(localStorage.getItem(key)||'null');}catch{return null;}
}
function activeDraft(){return drafts.find(d=>d.id===active);}
function addDraft(code,label){
  // Fork an edited example into a separate slot: do not overwrite another draft.
  const existing=new Set(drafts.map(d=>d.id));
  let number=1;
  while(existing.has('custom-'+number))number++;
  const draft={id:'custom-'+number,code:{...code},...(label?{label}: {})};
  drafts.push(draft);
  return draft;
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
  selection.value=active;
}
function restore(){
  const workspace=readStorage(workspaceKey);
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
  try{localStorage.setItem(workspaceKey,JSON.stringify({active,drafts}));return true;}
  catch{return false;}
}
function setValues(data){
  switching=true;
  try{for(const key of languages)fields[key].value=data[key];codeEditor?.replaceAll();}
  finally{switching=false;}
}
function compose() {
  const {html,css,lua}=values();
  // These editors are document fragments, not HTML injected into the host.
  if(/<\/style\b/i.test(css)||/<\/script\b/i.test(lua)) throw new Error('No incluyas etiquetas de cierre </style> o </script> dentro de los editores CSS/Lua.');
  if(html.length+css.length+lua.length>250000)throw new Error('El documento excede el límite del laboratorio.');
  if(/^\s*(?:<!doctype\s+html|<html\b)/i.test(html)){
    // Imported full documents retain their body/html attributes and metadata.
    const headEnd=html.toLowerCase().lastIndexOf('</head>');
    const bodyEnd=html.toLowerCase().lastIndexOf('</body>');
    if(headEnd<0||bodyEnd<headEnd)throw new Error('El documento HTML completo debe incluir head y body.');
    return html.slice(0,headEnd)+'<style>\n'+css+'\n</style>'+html.slice(headEnd,bodyEnd)+'<script type="text/lua">'+lua+'\n</script>'+html.slice(bodyEnd);
  }
  return '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>\n'+css+'\n</style></head><body>\n'+html+'\n<script type="text/lua">'+lua+'\n</script></body></html>';
}
let running=false;
let importing=false;
async function run(){
  if(running||importing||typeof window.__auroraRunPlayground!=='function')return;
  let source;
  try{source=compose();}catch(error){state.textContent=error.message;return;}
  running=true;runButton.disabled=true;state.textContent='Ejecutando…';const persisted=save();
  try{
    await window.__auroraRunPlayground(source);
    const errors=window.__ENGINE__?.consoleEntries?.filter(entry=>entry.level==='error').length||0;
    state.textContent=errors?'Consulta la consola':persisted?'Listo · Lua':'Listo · borradores en memoria';
  }catch(error){state.textContent=error.message||'Error';}
  finally{running=false;runButton.disabled=false;}
}
function setTab(lang,focus=false){
  for(const button of document.querySelectorAll('.play-tabs [data-language]')){
    const active=button.dataset.language===lang;
    button.setAttribute('aria-selected',String(active));
    button.tabIndex=active?0:-1;
    fields[button.dataset.language].hidden=true;
  }
  codeEditor?.select(lang,focus);
}
const tabs=[...document.querySelectorAll('.play-tabs [data-language]')];
for(const [index,button] of tabs.entries()){button.addEventListener('click',()=>setTab(button.dataset.language,true));button.addEventListener('keydown',event=>{const next=event.key==='ArrowLeft'?(index+tabs.length-1)%tabs.length:event.key==='ArrowRight'?(index+1)%tabs.length:event.key==='Home'?0:event.key==='End'?tabs.length-1:-1;if(next>=0){event.preventDefault();setTab(tabs[next].dataset.language);tabs[next].focus();}});}
const changed=()=>{if(!switching)state.textContent=save()?'Borrador guardado':'Borrador en memoria';};
for(const [lang,field] of Object.entries(fields))field.addEventListener('input',()=>{codeEditor?.syncField(lang);changed();});
document.addEventListener('keydown',event=>{if((event.ctrlKey||event.metaKey)&&event.key==='Enter'){event.preventDefault();void run();}});
runButton.addEventListener('click',run);
document.getElementById('play-load-example').addEventListener('click',()=>{
  if(running||importing)return;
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
  void run();
});

const importInput=document.getElementById('play-import-files');
const importButton=document.getElementById('play-import');
const importZone=document.getElementById('play-editor');
async function importFiles(files){
  if(running||importing){state.textContent='Espera a que termine la operación actual.';return;}
  importing=true;importButton.disabled=true;runButton.disabled=true;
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
  finally{importing=false;importButton.disabled=false;runButton.disabled=false;importInput.value='';}
}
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
document.getElementById('play-export').addEventListener('click',()=>{
  try {
    const url=URL.createObjectURL(new Blob([compose()],{type:'text/html'}));
    const a=document.createElement('a');a.href=url;a.download='aurora-playground.html';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }catch(error){state.textContent=error.message;}
});
setValues(restore());
refreshPicker();
save();
codeEditor=setupCodeEditor({mount:document.getElementById('play-code-editor'),fields,onChange:changed,onRun:()=>void run()});
setTab('html');
window.__auroraFocusLuaLine=line=>{setTab('lua',true);codeEditor?.gotoLine(line);};
const start=()=>void run();
if(typeof window.__auroraRunPlayground==='function')start();
else window.addEventListener('aurora-playground-ready',start,{once:true});
