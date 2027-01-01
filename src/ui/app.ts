// Interfaz del renderizador Aurora (Página A).
// Sin framework: DOM nativo + el motor de src/engine. El canvas es la
// superficie de pintura; los paneles son vistas del estado del motor.

import { RenderEngine } from '../engine/engine';
import { installGuestColorScheme } from './guest-color-scheme';
import type { NativeFormPostRequest } from '../engine/events/input';
import { installWispScriptConsent } from './wisp-script-consent';
import { installWispTrustedRequest } from './wisp-trusted-request';
import { readWispSettings, installWispSettings, makeWispBackend } from './wisp-settings';
import { parseStylesheet } from '../engine/css/parser';
import { isValidDeclarationValue } from '../engine/css/styledecl';
import { HTMLParser } from '../engine/html/parser';
import { DocumentFragment, elementWithStyle } from '../engine/dom/nodes';
import { decodeEntities } from '../engine/html/entities';
import { completionInCode, highlightConsoleCode, type ConsoleLanguage } from './console-code';

interface ConsoleEntry {
  level: 'log' | 'info' | 'warn' | 'error';
  parts: any[];
  source: 'page' | 'engine';
  time: number;
  commandLanguage?: ConsoleLanguage;
}

const VIEWPORT_PRESETS = [
  { label: 'Escritorio 1440×900', w: 1440, h: 900 },
  { label: 'Escritorio 1280×800', w: 1280, h: 800 },
  { label: 'Laptop 1024×768', w: 1024, h: 768 },
  { label: 'Tablet 768×1024', w: 768, h: 1024 },
  { label: 'Móvil 375×812', w: 375, h: 812 },
  { label: 'Móvil 414×896', w: 414, h: 896 },
];

const $ = <T extends HTMLElement = HTMLElement>(selector: string): T =>
  document.querySelector(selector) as T;

const canvas = $<HTMLCanvasElement>('#document-canvas');
const isPlayground = document.body.dataset.auroraPlayground === 'true';
const wispSettings = isPlayground ? null : readWispSettings();
const wispBackend = makeWispBackend(wispSettings);
let wispPostPending=false;
let wispNavigation: AbortController | null = null;
const statusEl = $('#status');
const consoleOutput = $('#console-output');
const consoleLines = $('#console-lines');
const consoleCount = $('#console-count');
const domTreeEl = $('#dom-tree');
const stylesOutput = $('#styles-output');
const loadingLayer = $('#loading-layer');
const inspectButton = $<HTMLButtonElement>('#inspect-button');
const stageCaption = $('#stage-caption');
const panel = $('.panel');
const viewportWidth = $<HTMLInputElement>('#viewport-width');
const viewportHeight = $<HTMLInputElement>('#viewport-height');
const viewportPreset = $<HTMLSelectElement>('#viewport-preset');
const documentUrl = $<HTMLInputElement>('#document-url');

const announce = (message: string) => { $('#aria-live').textContent = message; };
const fmtPx = (n: number) => `${Math.round(n * 10) / 10}px`;
const safeJson = (v: any) => {
  try { return JSON.stringify(v); } catch { return String(v); }
};

// ---------------------------------------------------------------------------
// Estado de la interfaz
// ---------------------------------------------------------------------------
let engine: RenderEngine | null = null;
let selectedUid: number | null = null;
let inspect = false;
const expanded = new Set<number>([1, 2, 3]);
const selectedPath = new Set<number>();
const entries: ConsoleEntry[] = [];
let currentTab: 'console' | 'elements' | 'styles' = 'console';

function setStatus(text: string) { statusEl.textContent = text; }

function setLoading(loading: boolean, message = 'Analizando documento…') {
  loadingLayer.hidden = !loading;
  const p = loadingLayer.querySelector('p');
  if (p) p.textContent = message;
}

// ---------------------------------------------------------------------------
// Consola
// ---------------------------------------------------------------------------
function appendPlaygroundError(container: HTMLElement, raw: string) {
  const lines = raw.split(/\r?\n/);
  const first = lines[0];
  const tag = first.match(/^\[([^\]]+)\]\s*/);
  const source = tag?.[1] ?? '';
  const body = tag ? first.slice(tag[0].length) : first;
  const location = body.match(/^(?:.*?playground\.html|lua):(\d+):\s*(.*)$/i);
  const isLua = !!location || /^lua(?::|$)/i.test(source) || /playground\.html/i.test(source);
  const heading = document.createElement('div');
  heading.className = 'play-console-error-head';
  const title = document.createElement('strong');
  title.textContent = isLua ? (/^lua:/.test(source) ? `[${source}]` : '[lua]') : 'Error del motor';
  heading.append(title);
  container.append(heading);
  const lineLink = (lineNumber: number) => {
    const jump = document.createElement('button');
    jump.type = 'button';
    jump.className = 'play-console-line-link';
    jump.textContent = `lua:${lineNumber}`;
    jump.title = `Ir a la línea ${lineNumber} en el editor Lua`;
    jump.addEventListener('click', () => (window as any).__auroraFocusLuaLine?.(lineNumber));
    return jump;
  };
  const message = document.createElement('div');
  message.className = 'play-console-error-message';
  if (location && Number.isSafeInteger(Number(location[1])) && Number(location[1]) > 0) {
    message.append(lineLink(Number(location[1])), document.createTextNode(`: ${location[2]}`));
  } else {
    message.textContent = body;
  }
  container.append(message);
  // Native luaL_traceback lists the actual VM frames, unlike Error.stack.
  // These frames begin with a tab. Stop at any host JS stack or duplicated error.
  const traceIndex = lines.findIndex(line => line === 'stack traceback:');
  if (isLua && traceIndex >= 0) {
    const trace = document.createElement('div');
    trace.className = 'play-console-lua-trace';
    const label = document.createElement('div');
    label.className = 'play-console-trace-label';
    label.textContent = 'Stack trace · Lua';
    trace.append(label);
    for (let i = traceIndex + 1; i < lines.length && /^\s+/.test(lines[i]); i++) {
      const frame = lines[i].trim();
      if (!frame || /^at\s/.test(frame)) break;
      if (/<aurora-/.test(frame)) continue;
      const row = document.createElement('div');
      row.className = 'play-console-trace-frame';
      const cleaned = frame.replace(/(?:[^\s<>]*\/)?playground\.html(?=:\d+)/gi, 'lua');
      const frameLocation = cleaned.match(/^lua:(\d+)(.*)$/);
      if (frameLocation && Number(frameLocation[1]) > 0) {
        row.append(lineLink(Number(frameLocation[1])), document.createTextNode(frameLocation[2]));
      } else row.textContent = cleaned;
      trace.append(row);
    }
    if (trace.childElementCount > 1) container.append(trace);
  }
  // Retain the complete original diagnostic for engine debugging only.
  const details = document.createElement('details');
  details.className = 'play-console-error-details';
  const summary = document.createElement('summary');
  summary.textContent = 'Detalles técnicos';
  const stack = document.createElement('pre');
  stack.textContent = raw;
  details.append(summary, stack);
  container.append(details);
}

function appendConsole(entry: ConsoleEntry) {
  entries.push(entry);
  if (entries.length > 400) entries.shift();
  const empty = consoleLines.querySelector('.empty');
  if (empty) empty.remove();
  const line = document.createElement('div');
  line.className = `console-line ${entry.level}`;
  const time = document.createElement('span');
  time.className = 'console-time';
  time.textContent = new Date(entry.time).toLocaleTimeString('es', { hour12: false });
  const source = document.createElement('span');
  source.className = 'console-source';
  source.textContent = entry.source === 'engine' ? '⚙' : '›';
  const message = document.createElement('span');
  const raw = entry.parts.map((p) => (typeof p === 'object' ? safeJson(p) : String(p))).join(' ');
  if (entry.commandLanguage) {
    message.className='console-executed-command';
    const code=document.createElement('span');code.className='console-command-code';
    highlightConsoleCode(code,String(entry.parts[1]??''),entry.commandLanguage);
    message.append(document.createTextNode(String(entry.parts[0]??'')+' '),code);
  } else if (isPlayground && entry.level === 'error') {
    message.className = 'play-console-error';
    appendPlaygroundError(message, raw);
  } else message.textContent = raw;
  line.append(time, source, message);
  const scroller = consoleOutput;
  const follow = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 36;
  consoleLines.appendChild(line);
  while (consoleLines.childElementCount > 400) consoleLines.firstElementChild?.remove();
  if (follow) scroller.scrollTop = scroller.scrollHeight;
  updateConsoleCount();
}

function updateConsoleCount() {
  consoleCount.textContent = `${entries.length} mensaje${entries.length === 1 ? '' : 's'}`;
}

const consoleForm = $<HTMLFormElement>('#console-command-form');
const consoleLanguage = $<HTMLSelectElement>('#console-language');
const consoleCommand = $<HTMLTextAreaElement>('#console-command');
const consoleRun = $<HTMLButtonElement>('#console-execute');
const consoleConsent = $<HTMLDialogElement>('#console-js-confirm');
const draftHighlight=document.createElement('div');draftHighlight.className='console-draft-highlight';
draftHighlight.setAttribute('aria-hidden','true');consoleCommand.before(draftHighlight);
const consoleLanguageValue=()=>consoleLanguage.value as ConsoleLanguage;
function syncDraftGeometry(){
  draftHighlight.style.width=(consoleCommand.clientWidth+2)+'px';
  draftHighlight.scrollTop=consoleCommand.scrollTop;draftHighlight.scrollLeft=consoleCommand.scrollLeft;
}
function syncDraftHighlight(){
  highlightConsoleCode(draftHighlight,consoleCommand.value,consoleLanguageValue(),true);
  syncDraftGeometry();
}
consoleCommand.addEventListener('scroll',syncDraftGeometry,{passive:true});
new ResizeObserver(syncDraftGeometry).observe(consoleCommand);
let manualJsDocument: unknown = null;
const hasManualJs = () => !!engine?.document && manualJsDocument === engine.document;
const consoleHistory: Record<'javascript' | 'lua', string[]> = { javascript: [], lua: [] };
let historyPosition = 0;
let historyDraft = '';
const completions = $('#console-completions');
let suggestionItems: string[] = [];
let suggestionIndex = 0;
let suggestionRange = {start:0,end:0};
type SuggestionToken = {
  owner:RenderEngine; doc:unknown; language:'javascript'|'lua'; path:string[]; pathKey:string;
  prefix:string; value:string; caret:number; start:number; end:number; revision:number;
};
let suggestionRequest = 0;
let suggestionTimer: number | undefined;
let suggestionToken: SuggestionToken | null = null;
let queuedSuggestion: SuggestionToken | null = null;
let queryInFlight = false;
let optionSerial = 0;
let popupWidth = 126;
let popupSide: 'up'|'down'|null = null;
const suggestionCache = new Map<string,string[]>();
const activeHistory = () => consoleHistory[consoleLanguage.value as 'javascript' | 'lua'];
function hideSuggestionList() {
  suggestionItems=[];
  suggestionIndex=0;
  if(!completions.hidden)completions.hidden=true;
  completions.replaceChildren();
  completions.removeAttribute('aria-busy');
  consoleCommand.setAttribute('aria-expanded','false');
  consoleCommand.removeAttribute('aria-activedescendant');
}
function closeSuggestions() {
  suggestionRequest++;
  window.clearTimeout(suggestionTimer);suggestionTimer=undefined;
  suggestionToken=null;queuedSuggestion=null;
  suggestionCache.clear();popupWidth=126;popupSide=null;
  hideSuggestionList();
}
function sameSuggestionScope(a:SuggestionToken,b:SuggestionToken) {
  return a.owner===b.owner && a.doc===b.doc && a.language===b.language &&
    a.pathKey===b.pathKey && a.start===b.start;
}
function suggestionIsCurrent(token:SuggestionToken) {
  return suggestionToken===token && token.revision===suggestionRequest && token.owner===engine &&
    token.doc===engine?.document && engine.ready && !consoleRun.disabled &&
    token.value===consoleCommand.value && token.caret===consoleCommand.selectionStart &&
    token.caret===consoleCommand.selectionEnd && token.language===consoleLanguage.value &&
    document.activeElement===consoleCommand &&
    (token.language!=='javascript'||engine.pageScripting.javascript||hasManualJs());
}
function selectSuggestion(index: number) {
  if (!suggestionItems.length) return;
  suggestionIndex = (index + suggestionItems.length) % suggestionItems.length;
  [...completions.children].forEach((node, i) => {
    const selected=String(i===suggestionIndex);
    if(node.getAttribute('aria-selected')!==selected)node.setAttribute('aria-selected',selected);
  });
  const selected = completions.children[suggestionIndex] as HTMLElement;
  if(consoleCommand.getAttribute('aria-activedescendant')!==selected.id)
    consoleCommand.setAttribute('aria-activedescendant',selected.id);
  const itemBox=selected.getBoundingClientRect(), listBox=completions.getBoundingClientRect();
  if(itemBox.top<listBox.top)completions.scrollTop-=listBox.top-itemBox.top;
  else if(itemBox.bottom>listBox.bottom)completions.scrollTop+=itemBox.bottom-listBox.bottom;
}
function acceptSuggestion(index = suggestionIndex) {
  const name = suggestionItems[index],token=suggestionToken;
  if (!name||!token||!suggestionIsCurrent(token)||!name.startsWith(token.prefix))return;
  consoleCommand.setRangeText(name,token.start,token.end,'end');
  closeSuggestions();
  resizePrompt();
  consoleCommand.focus();
}
// Keep option DOM identity, selection and scroll while the guest lookup catches
// up. Only show names actually returned by safe guest introspection.
function renderSuggestions(items:string[],pending=false) {
  const previous=suggestionItems[suggestionIndex];
  const oldScroll=completions.scrollTop;
  suggestionItems=items;
  const existing=new Map([...completions.querySelectorAll<HTMLElement>('[data-completion]')]
    .map(node=>[node.dataset.completion!,node]));
  for(const [name,node] of existing)if(!items.includes(name))node.remove();
  const pendingNode=completions.querySelector('.completion-pending');
  if(items.length)pendingNode?.remove();
  for(const [index,item] of items.entries()){
    let option=existing.get(item);
    if(!option){
      option=document.createElement('div');option.id='console-suggestion-'+(++optionSerial);
      option.dataset.completion=item;option.setAttribute('role','option');option.textContent=item;
      option.addEventListener('pointerdown',event=>event.preventDefault());
      option.addEventListener('pointermove',()=>{const i=suggestionItems.indexOf(item);if(i>=0)selectSuggestion(i);});
      option.addEventListener('click',()=>{const i=suggestionItems.indexOf(item);if(i>=0)acceptSuggestion(i);});
    }
    if(completions.children[index]!==option)completions.insertBefore(option,completions.children[index]??null);
  }
  if(!items.length){
    if(!pending||completions.hidden){hideSuggestionList();return;}
    // A bounded previous lookup can omit names for a narrower prefix. Keep the
    // existing surface, but never present an unrelated/stale option as valid.
    if(!pendingNode){
      const message=document.createElement('div');message.className='completion-pending';
      message.setAttribute('role','option');message.setAttribute('aria-disabled','true');
      message.textContent='Buscando…';completions.append(message);
    }
    consoleCommand.removeAttribute('aria-activedescendant');
  }
  if(completions.hidden)completions.hidden=false;
  if(consoleCommand.getAttribute('aria-expanded')!=='true')consoleCommand.setAttribute('aria-expanded','true');
  if(pending){if(completions.getAttribute('aria-busy')!=='true')completions.setAttribute('aria-busy','true');}
  else completions.removeAttribute('aria-busy');
  positionSuggestions();
  completions.scrollTop=oldScroll;
  if(items.length)selectSuggestion(Math.max(0,items.indexOf(previous)));
}
function cachedMatches(prefix:string):string[]{
  return [...new Set([...suggestionCache.values()].flat().filter(name=>name.startsWith(prefix)))]
    .sort().slice(0,40);
}
async function flushSuggestionQuery(){
  if(queryInFlight||!queuedSuggestion)return;
  const token=queuedSuggestion;queuedSuggestion=null;
  if(!suggestionIsCurrent(token))return;
  queryInFlight=true;
  try{
    const names=await token.owner.completeConsole(token.language,token.path,token.prefix,isPlayground&&hasManualJs());
    if(!suggestionIsCurrent(token))return;
    const safe=names.filter(name=>name.startsWith(token.prefix));
    suggestionCache.set(token.prefix,safe);
    while(suggestionCache.size>8)suggestionCache.delete(suggestionCache.keys().next().value!);
    // Exact identifiers are valid completion choices, never implicit execution.
    renderSuggestions(safe.slice(0,40));
  }catch{
    if(suggestionIsCurrent(token)){
      const cached=cachedMatches(token.prefix);
      renderSuggestions(cached);
    }
  }finally{
    queryInFlight=false;
    // Only one guest query runs at once; the latest pending token wins.
    if(queuedSuggestion&&suggestionTimer===undefined)void flushSuggestionQuery();
  }
}
function resizePrompt() {
  consoleCommand.style.height = 'auto';
  consoleCommand.style.height = Math.min(consoleCommand.scrollHeight,160) + 'px';
  syncDraftHighlight();
}
// Caret geometry mirrors only the host textarea's own text, not the guest DOM.
function positionSuggestions() {
  if (completions.hidden) return;
  const field = consoleCommand.getBoundingClientRect();
  const scroll = consoleOutput.getBoundingClientRect();
  if (field.bottom <= scroll.top || field.top >= scroll.bottom || !field.width) {
    closeSuggestions(); return;
  }
  const css = getComputedStyle(consoleCommand);
  const mirror = document.createElement('div');
  Object.assign(mirror.style, {
    position:'fixed', visibility:'hidden', pointerEvents:'none', left:'0', top:'0',
    boxSizing:'border-box', width:field.width+'px', font:css.font, letterSpacing:css.letterSpacing,
    tabSize:css.tabSize, whiteSpace:'pre-wrap', overflowWrap:'break-word',
    padding:css.padding, border:css.border, lineHeight:css.lineHeight
  });
  const mark=document.createElement('span');
  mark.textContent='\u200b';
  // Anchor to the beginning of the identifier, like desktop DevTools.
  mirror.append(document.createTextNode(consoleCommand.value.slice(0,suggestionRange.start)),mark,
    document.createTextNode(consoleCommand.value.slice(suggestionRange.start)));
  document.body.append(mirror);
  const origin=mirror.getBoundingClientRect(), token=mark.getBoundingClientRect();
  const left=field.left+token.left-origin.left-consoleCommand.scrollLeft;
  const top=field.top+token.top-origin.top-consoleCommand.scrollTop;
  const bottom=top+Math.max(15,token.height);
  mirror.remove();
  const viewport=window.visualViewport;
  const vw=viewport?.width??window.innerWidth, vh=viewport?.height??window.innerHeight;
  const vx=viewport?.offsetLeft??0, vy=viewport?.offsetTop??0;
  const gap=4, availableWidth=Math.max(80,vw-2*gap);
  popupWidth=Math.max(popupWidth,Math.min(300,Math.max(0,...suggestionItems.map(i=>i.length))*7.1+28));
  completions.style.width=Math.min(availableWidth,popupWidth)+'px';
  const above=top-vy-gap, below=vy+vh-bottom-gap;
  const desiredHeight=Math.min(194,Math.max(1,suggestionItems.length)*22+8);
  // Keep the side stable while a token is refined, unless it no longer fits.
  const upward=popupSide==='up'?(above>=Math.min(desiredHeight,40)||above>=below):
    popupSide==='down'?!(below>=Math.min(desiredHeight,40)||below>=above):below<desiredHeight&&above>below;
  popupSide=upward?'up':'down';
  completions.style.maxHeight=Math.max(24,Math.min(desiredHeight,upward?above:below))+'px';
  const box=completions.getBoundingClientRect();
  completions.style.left=Math.max(vx+gap,Math.min(left,vx+vw-box.width-gap))+'px';
  completions.style.top=Math.max(vy+gap,Math.min(upward?top-box.height-gap:bottom+gap,vy+vh-box.height-gap))+'px';
}
document.addEventListener('scroll',event=>{if(event.target!==completions)positionSuggestions();},{capture:true,passive:true});
window.addEventListener('resize',positionSuggestions);
window.visualViewport?.addEventListener('resize',positionSuggestions);
window.visualViewport?.addEventListener('scroll',positionSuggestions);

function requestSuggestions(immediate=false) {
  if(!engine?.ready||!consoleLanguage.value||consoleRun.disabled||consoleCommand.selectionStart!==consoleCommand.selectionEnd||
      document.activeElement!==consoleCommand){closeSuggestions();return;}
  const value=consoleCommand.value,caret=consoleCommand.selectionStart,before=value.slice(0,caret);
  // Only complete identifier/member tokens; never evaluate the typed expression.
  const match=before.match(/(?:^|[^\w.$:])((?:[$a-zA-Z_][\w$]*[.:])*)([$a-zA-Z_][\w$]*|)$/);
  if(!match||(!match[1]&&!match[2]&&!immediate)){closeSuggestions();return;}
  const path=match[1].split(/[.:]/).filter(Boolean),prefix=match[2]||'';
  const language=consoleLanguage.value as 'javascript'|'lua';
  if(path.length>4||before.length>100000||prefix.length>80||!completionInCode(value,caret,language)||
      (language==='javascript'&&!engine.pageScripting.javascript&&!hasManualJs())){
    closeSuggestions();return;
  }
  const token:SuggestionToken={
    owner:engine,doc:engine.document,language,path,pathKey:match[1],prefix,value,caret,start:caret-prefix.length,
    end:caret+(value.slice(caret).match(/^[\w$]*/)?.[0].length??0),revision:suggestionRequest+1
  };
  const previous=suggestionToken;
  const sameScope=!!previous&&sameSuggestionScope(previous,token);
  if(sameScope&&previous.value===value&&previous.caret===caret&&!immediate){positionSuggestions();return;}
  if(!sameScope)closeSuggestions();
  token.revision=++suggestionRequest;
  suggestionToken=token;suggestionRange={start:token.start,end:token.end};
  window.clearTimeout(suggestionTimer);suggestionTimer=undefined;
  const cached=cachedMatches(prefix);
  if(cached.length||!completions.hidden)renderSuggestions(cached,true);
  queuedSuggestion=token;
  if(immediate)void flushSuggestionQuery();
  else suggestionTimer=window.setTimeout(()=>{
    suggestionTimer=undefined;void flushSuggestionQuery();
  },80);
}
consoleCommand.addEventListener('beforeinput',event=>{
  const input=event as InputEvent;
  if(input.isComposing||input.defaultPrevented)return;
  const field=consoleCommand,start=field.selectionStart,end=field.selectionEnd,data=input.data;
  const pairs:Record<string,string>={'(':')','[':']','{':'}'};
  // Pair only in code. Quoted literals and comments retain normal text input.
  if(!completionInCode(field.value,start,consoleLanguageValue()))return;
  let replacement:string|undefined,selectionStart=start,selectionEnd=end;
  if(input.inputType==='insertText'&&data&&Object.hasOwn(pairs,data)){
    replacement=data+field.value.slice(start,end)+pairs[data];
    selectionStart=start+1;selectionEnd=end+1;
  }else if(input.inputType==='insertText'&&data&&Object.values(pairs).includes(data)&&start===end&&field.value[start]===data){
    event.preventDefault();field.setSelectionRange(start+1,start+1);requestSuggestions();return;
  }else if(input.inputType==='deleteContentBackward'&&start===end&&start>0&&Object.hasOwn(pairs,field.value[start-1])&&pairs[field.value[start-1]]===field.value[start]){
    event.preventDefault();field.setRangeText('',start-1,start+1,'end');
    field.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:input.inputType}));return;
  }
  if(replacement!==undefined){
    event.preventDefault();field.setRangeText(replacement,start,end,'end');
    field.setSelectionRange(selectionStart,selectionEnd);
    field.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data}));
  }
});
consoleCommand.addEventListener('input',event => { resizePrompt(); historyPosition=activeHistory()?.length ?? 0; if(!(event as InputEvent).isComposing)requestSuggestions(); });
consoleCommand.addEventListener('compositionstart',closeSuggestions);
consoleCommand.addEventListener('compositionend',()=>requestSuggestions());
consoleCommand.addEventListener('click',()=>requestSuggestions());
consoleCommand.addEventListener('keyup',event=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)&&!event.isComposing)requestSuggestions();});
consoleCommand.addEventListener('blur',closeSuggestions);
consoleLanguage.addEventListener('change',() => { closeSuggestions(); historyPosition=activeHistory()?.length ?? 0; historyDraft='';updateConsolePolicy();syncDraftHighlight(); });

function updateConsolePolicy() {
  if (!engine) return;
  for (const option of consoleLanguage.options) {
    option.disabled = !engine.pageScripting[option.value as 'javascript'|'lua'] && !(option.value==='javascript'&&isPlayground);
  }
  if (consoleLanguage.selectedOptions[0]?.disabled) {
    consoleLanguage.value = [...consoleLanguage.options].find(option => !option.disabled)?.value ?? '';
  }
  $('#console-runtime-note').textContent = isPlayground && !engine.pageScripting.javascript
    ? (hasManualJs() ? 'JS en consola · scripts de página desactivados'
      : consoleLanguage.value==='javascript' ? 'JS: se habilita al ejecutar' : 'Scripts JS de página desactivados')
    : 'Consola de Aurora (no del navegador anfitrión).';
}
async function confirmManualJs():Promise<boolean>{
  if(!engine||!isPlayground)return false;
  if(engine.pageScripting.javascript||hasManualJs())return true;
  const documentAtRequest=engine.document;
  consoleConsent.returnValue='cancel';
  return new Promise(resolve=>{
    consoleConsent.addEventListener('close',()=>{
      const allowed=consoleConsent.returnValue==='allow'&&engine?.document===documentAtRequest;
      if(allowed)manualJsDocument=documentAtRequest;
      updateConsolePolicy();resolve(allowed);
    },{once:true});
    consoleConsent.showModal();
  });
}
consoleForm.addEventListener('submit', async event => {
  event.preventDefault();
  const source = consoleCommand.value;
  if (!source.trim() || !engine || !consoleLanguage.value || consoleRun.disabled) return;
  const language = consoleLanguage.value as 'javascript' | 'lua';
  consoleRun.disabled = true;
  if(language==='javascript'&&!engine.pageScripting.javascript&&!hasManualJs()){
    closeSuggestions();
    if(!await confirmManualJs()) {consoleRun.disabled=false;consoleCommand.focus();return;}
  }
  appendConsole({level:'info', parts:[language === 'lua' ? 'Lua >' : 'JS >', source], source:'engine', time:Date.now(),commandLanguage:language});
  consoleOutput.scrollTop = consoleOutput.scrollHeight;
  closeSuggestions();
  const history = consoleHistory[language];
  history.push(source);
  if (history.length > 100) history.shift();
  historyPosition = history.length;
  historyDraft = '';
  consoleCommand.value = '';
  resizePrompt();
  try {
    await engine.evaluateConsole(language, source, isPlayground && hasManualJs());
    if (selectedUid !== null && currentTab === 'styles') {
      const element = findElementByUid(selectedUid);
      if (element) renderStyles(element);
    }
  } catch (error: any) {
    appendConsole({level:'error', parts:[error?.message ?? String(error)], source:'engine', time:Date.now()});
  } finally {
    consoleRun.disabled = false;
    consoleOutput.scrollTop = consoleOutput.scrollHeight;
    consoleCommand.focus();
  }
});
consoleCommand.addEventListener('keydown', event => {
  if (event.isComposing) return;
  if (event.key === 'Escape') { closeSuggestions(); return; }
  if (event.ctrlKey && event.code === 'Space') { event.preventDefault(); requestSuggestions(true); return; }
  if (!completions.hidden && !event.altKey && !event.shiftKey) {
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') { event.preventDefault(); selectSuggestion(suggestionIndex + (event.key==='ArrowUp'?-1:1)); return; }
    if (event.key === 'Tab' || event.key === 'Enter') {
      event.preventDefault();
      if(suggestionItems.length)acceptSuggestion();
      // A visible pending list is still a completion interaction, not Run.
      // Prevent a held Enter key from accidentally submitting after accepting.
      return;
    }
  }
  if(event.key==='Enter'&&event.repeat&&!event.shiftKey){event.preventDefault();return;}
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault(); consoleForm.requestSubmit();
  } else if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') &&
      (event.altKey || (!consoleCommand.value.includes('\n') && consoleCommand.selectionStart === consoleCommand.selectionEnd))) {
    const history = activeHistory();
    if (!history?.length) return;
    event.preventDefault();
    closeSuggestions();
    if (historyPosition === history.length) historyDraft = consoleCommand.value;
    historyPosition = Math.max(0, Math.min(history.length, historyPosition + (event.key === 'ArrowUp' ? -1 : 1)));
    consoleCommand.value = history[historyPosition] ?? historyDraft;
    consoleCommand.setSelectionRange(consoleCommand.value.length,consoleCommand.value.length);
    resizePrompt();
  }
});

// ---------------------------------------------------------------------------
// Árbol DOM
// ---------------------------------------------------------------------------
function selectElement(uid: number | null, stayInElements = false) {
  selectedUid = uid;
  selectedPath.clear();
  if (uid === null) {
    if(engine){engine.highlightElement=null;engine.requestPaint();}
    for (const row of domTreeEl.querySelectorAll<HTMLElement>('.tree-row.selected')) {
      row.classList.remove('selected'); row.removeAttribute('aria-current');
    }
    stylesOutput.innerHTML = '<div class="empty">Selecciona un elemento en la pestaña Elementos o con el modo Inspeccionar.</div>';
    return;
  }
  const el = findElementByUid(uid);
  if (!el) {selectElement(null,stayInElements);return;}
  // Reveal the complete ancestor chain, including paths deeper than the
  // ordinary browsing cap. Preserve unrelated branches and the Styles tab.
  for (let node = el; node; node = node.parentElement) {
    selectedPath.add(node.uid);
    expanded.add(node.uid);
  }
  if (stayInElements) {
    for (const row of domTreeEl.querySelectorAll<HTMLElement>('.tree-row[data-uid]')) {
      const active = row.dataset.uid === String(uid);
      row.classList.toggle('selected',active);
      if(active) row.setAttribute('aria-current','true');else row.removeAttribute('aria-current');
    }
  } else buildTree();
  engine!.highlightElement = el;
  engine!.requestPaint();
  renderStyles(el);
  if (!stayInElements) setTab('styles');
  announce(`Seleccionado ${el.tagName.toLowerCase()}${el.id ? ` ${el.id}` : ''}`);
}

function findNodeByUid(uid: number): any {
  const root: any = engine?.document?.documentElement;
  if (!root) return null;
  if (root.uid === uid) return root;
  for (const d of root.descendants()) if (d.uid === uid) return d;
  return null;
}
function findElementByUid(uid: number): any {
  const node = findNodeByUid(uid);
  return node?.nodeType === 1 ? node : null;
}
const treeStatus = document.createElement('div');
treeStatus.className='tree-edit-status';
treeStatus.setAttribute('role','status');
domTreeEl.before(treeStatus);
const liveNode = (node:any) => !!node && findNodeByUid(node.uid) === node;
const passiveTag = (node:any) => node?.nodeType!==1 || !['script','style','link','meta','base','iframe','object','embed'].includes(String(node.tagName).toLowerCase());
function updateDomSelection(node:any) {
  treeStatus.textContent='';
  engine?.flushLayout();
  const selected=node?.nodeType===1?node:node?.parentElement;
  if(liveNode(selected)) selectElement(selected.uid,true);
  else selectElement(null,true);
  buildTree();
}
function validateAttribute(el:any,name:string,value:string) {
  if(!liveNode(el)||!passiveTag(el)) throw Error('El nodo ya no está disponible o requiere el editor de código.');
  if(!/^[a-zA-Z_:][\w:.-]{0,127}$/.test(name)||/^on/i.test(name)||
      (/^(href|src|formaction|action|xlink:href)$/i.test(name)&&/^\s*javascript:/i.test(value))) throw Error('Atributo no apto para una edición segura en vivo.');
  if(value.length>100000) throw Error('El atributo supera el límite de edición.');
}
function applyAttribute(el:any,name:string,value:string) {
  validateAttribute(el,name,value);el.setAttribute(name,value);
}
function applyAttributeToken(el:any,oldName:string,source:string) {
  if(!liveNode(el)||!passiveTag(el))throw Error('El nodo ya no está disponible o requiere el editor de código.');
  const token=source.trim();
  if(!token){el.removeAttribute(oldName);return;}
  // One complete attribute only. Decode with Aurora's own HTML entity decoder.
  const parsed=token.match(/^([a-zA-Z_:][\w:.-]{0,127})(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>\x60=]+)))?$/);
  if(!parsed)throw Error('Escribe un atributo válido: nombre="valor", o solo nombre.');
  const isHtml=el.namespaceURI==='http://www.w3.org/1999/xhtml';
  const name=isHtml?parsed[1].toLowerCase():parsed[1];
  const value=decodeEntities(parsed[2]??parsed[3]??parsed[4]??'');
  validateAttribute(el,name,value);
  const old=isHtml?oldName.toLowerCase():oldName;
  if(name!==old&&el.hasAttribute(name))throw Error('Ya existe un atributo con ese nombre.');
  // No old key is removed until the replacement has passed all checks.
  el.setAttribute(name,value);
  if(name!==old)el.removeAttribute(old);
}
function inlineTreeEdit(span:HTMLElement, initial:string, label:string, apply:(value:string)=>void) {
  if(domTreeEl.querySelector('.tree-inline-editor')) return;
  const row=span.closest<HTMLElement>('.tree-row')!;
  const attribute=span.dataset.attribute;
  const input=attribute ? document.createElement('input') : document.createElement('textarea');
  input.className='tree-inline-editor '+span.className.replace('tree-block-text','');
  input.value=initial;input.spellcheck=false;input.setAttribute('aria-label',label);
  input.maxLength=100000;input.autocomplete='off';
  if(input instanceof HTMLTextAreaElement){input.rows=1;input.setAttribute('wrap','soft');}
  const wrapper=document.createElement('span');
  wrapper.className='tree-edit-token '+span.className.replace('tree-block-text','');
  if(attribute)wrapper.append(document.createTextNode(' '));
  wrapper.append(input);
  row.classList.add('editing');row.removeAttribute('role');row.removeAttribute('tabindex');
  span.replaceWith(wrapper);
  const size=()=>{
    const rowBox=row.getBoundingClientRect(), start=wrapper.getBoundingClientRect().left;
    // Preserve the existing syntax outside the edited value, including </tag>.
    let suffix=0;
    for(let next=wrapper.nextElementSibling; next; next=next.nextElementSibling) {
      if(!next.classList.contains('tree-box'))suffix+=next.getBoundingClientRect().width;
    }
    const multiline=!attribute&&input.value.includes('\n');
    wrapper.classList.toggle('multiline',multiline);
    row.classList.toggle('multiline-edit',multiline);
    row.classList.remove('tree-multiline');
    const cap=Math.max(24,multiline?rowBox.right-wrapper.getBoundingClientRect().left-12:rowBox.right-start-suffix-(attribute?7:0)-10);
    let longest=1;
    for(const line of input.value.split('\n'))longest=Math.max(longest,line.length);
    input.style.maxWidth=cap+'px';
    input.style.setProperty('--text-ch',Math.min(longest+1,10000)+'ch');
    if(input instanceof HTMLTextAreaElement){
      input.style.height='auto';
      if(!CSS.supports('field-sizing','content'))input.style.height=Math.min(input.scrollHeight+2,180)+'px';
    }
  };
  const observer=new ResizeObserver(size);observer.observe(domTreeEl);
  let done=false;
  const finish=(save:boolean)=>{
    if(done)return;done=true;observer.disconnect();
    try {if(save && input.value!==initial) apply(input.value);treeStatus.textContent='';}
    catch(e:any){treeStatus.textContent=e?.message??String(e);}
    wrapper.replaceWith(span);row.classList.remove('editing','multiline-edit');row.setAttribute('role','button');row.tabIndex=0;
    buildTree();
    if(selectedUid!==null){const selected=findElementByUid(selectedUid);if(selected)renderStyles(selected);}
  };
  input.addEventListener('click',event=>event.stopPropagation());
  input.addEventListener('dblclick',event=>event.stopPropagation());
  input.addEventListener('input',size);
  input.addEventListener('keydown',raw=>{
    const event=raw as KeyboardEvent;
    if(event.isComposing)return;
    if((event.key==='Enter'&&!event.shiftKey)||event.key==='Escape'){
      event.preventDefault();event.stopPropagation();finish(event.key==='Enter');
    }
  });
  input.addEventListener('blur',()=>finish(true));
  size();input.focus();input.select();
}
function editTreeText(span:HTMLElement,node:any) {
  inlineTreeEdit(span,String(node.textContent),'Editar contenido de texto',value=>{
    if(!liveNode(node)||!passiveTag(node.nodeType===1?node:node.parentElement))throw Error('No es un nodo de texto editable.');
    if(value.length>100000)throw Error('Texto demasiado largo.');
    node.textContent=value;engine?.flushLayout();
  });
}
function editTreeAttribute(span:HTMLElement,el:any,name:string) {
  inlineTreeEdit(span,span.textContent?.trim()??name,'Editar atributo '+name,value=>{
    applyAttributeToken(el,name,value);engine?.flushLayout();
  });
}
// Explicit, bounded edit in the engine's DOM. The host never receives this
// markup via innerHTML. Active metadata/scripts are edited in the source editor.
function checkedFragment(source:string):any {
  if(source.length>100000)throw Error('HTML demasiado largo.');
  // Parse against a detached context: the document-mode fragment path can
  // relocate head elements into a separate implicit document. Inspect the
  // exact detached tree before touching a live node.
  const context=elementWithStyle('div');
  HTMLParser.parseFragment(source,context);
  let visited=0;
  for(const node of context.descendants()){
    if(++visited>4000)throw Error('Demasiados nodos para una edición en vivo.');
    if(!passiveTag(node)|| (node.nodeType===1 && ['html','head','body','title'].includes(String((node as any).tagName).toLowerCase())))throw Error('Usa el editor de código para scripts, hojas de estilo o metadatos.');
    if(node.nodeType===1){
      for(const [key,value] of (node as any)._attrs)if(/^on/i.test(key)||(/^(href|src|action|formaction|xlink:href)$/i.test(key)&&/^\s*javascript:/i.test(value)))throw Error('No se insertan controladores ni URL JavaScript desde el inspector.');
    }
  }
  const fragment=new DocumentFragment(null);
  for(const child of [...context.childNodes]) fragment.appendChild(child);
  return fragment;
}
function markupDialog(title:string,initial:string,save:(value:string)=>void) {
  const dialog=document.createElement('dialog');dialog.className='tree-editor-dialog';dialog.setAttribute('aria-labelledby','tree-dialog-title');
  const form=document.createElement('form');
  const heading=document.createElement('h3');heading.id='tree-dialog-title';heading.textContent=title;
  const field=document.createElement('textarea');field.rows=8;field.value=initial;field.spellcheck=false;field.setAttribute('aria-label',title);
  const status=document.createElement('p');status.setAttribute('role','status');status.className='tree-edit-status';
  const controls=document.createElement('div');controls.className='tree-dialog-controls';
  // close events are queued by browsers: remove synchronously on explicit
  // submit/cancel so the next menu action cannot encounter a stale dialog/form.
  const dismiss=()=>{if(dialog.open)dialog.close();dialog.remove();};
  const cancel=document.createElement('button');cancel.type='button';cancel.className='ghost';cancel.textContent='Cancelar';cancel.onclick=dismiss;
  const apply=document.createElement('button');apply.type='submit';apply.className='ghost';apply.textContent='Aplicar';
  controls.append(cancel,apply);form.append(heading,field,status,controls);dialog.append(form);
  form.addEventListener('submit',event=>{
    event.preventDefault();
    if(!dialog.open||!dialog.isConnected)return;
    try{save(field.value);dismiss();}catch(e:any){status.textContent=e?.message??String(e);}
  });
  dialog.addEventListener('cancel',event=>{event.preventDefault();dismiss();});
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  document.body.append(dialog);dialog.showModal();field.focus();
}
function selectorFor(el:any):string {
  const path:string[]=[];
  for(let node=el;node;node=node.parentElement){
    if(node.id && engine?.document?.querySelectorAll('#'+CSS.escape(node.id)).length===1){path.unshift('#'+CSS.escape(node.id));break;}
    let same=0,index=0;for(const child of node.parentElement?.children??[]){if(child.tagName===node.tagName){same++;if(child===node)index=same;}}
    path.unshift(CSS.escape(String(node.tagName).toLowerCase())+(same>1?':nth-of-type('+index+')':''));
  }
  return path.join(' > ');
}
let openTreeMenu:HTMLDivElement|null=null;
function closeTreeMenu(restore=true) {
  const menu=openTreeMenu;if(!menu)return;
  openTreeMenu=null;
  const row=menu.dataset.returnUid?domTreeEl.querySelector<HTMLElement>('[data-uid="'+menu.dataset.returnUid+'"]'):null;
  menu.remove();
  if(restore)row?.focus();
}
document.addEventListener('pointerdown',event=>{if(openTreeMenu&&!openTreeMenu.contains(event.target as Node))closeTreeMenu(false);});
document.addEventListener('scroll',event=>{ if(openTreeMenu && !openTreeMenu.contains(event.target as Node)) closeTreeMenu(false); },true);
function showTreeMenu(el:any,x:number,y:number,attribute?:string) {
  if(!liveNode(el))return;
  closeTreeMenu(false);
  selectElement(el.uid,true);
  const menu=document.createElement('div');menu.className='tree-context-menu';menu.setAttribute('role','menu');menu.setAttribute('aria-label','Acciones del elemento');menu.dataset.returnUid=String(el.uid);
  const rootProtected=el===engine?.document?.documentElement||['head','body'].includes(String(el.tagName).toLowerCase());
  const mutable=passiveTag(el);
  const canContain=mutable&&!['area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr'].includes(String(el.tagName).toLowerCase());
  const checked=()=>{if(!liveNode(el))throw Error('El elemento ya no está disponible.');};
  const action=(label:string,run:()=>void|Promise<void>,enabled=true)=>{
    const button=document.createElement('button');button.type='button';button.setAttribute('role','menuitem');button.textContent=label;button.disabled=!enabled;
    button.addEventListener('click',async()=>{closeTreeMenu();try{checked();await run();}catch(e:any){treeStatus.textContent=e?.message??String(e);}});
    menu.append(button);
  };
  const copy=async(value:string)=>{await navigator.clipboard.writeText(value);treeStatus.textContent='Copiado al portapapeles.';};
  action('Editar como HTML',()=>markupDialog('Editar como HTML',el.outerHTMLBounded(4000,100000),value=>{
    checked();const parent=el.parentNode,fragment=checkedFragment(value),first=fragment.firstChild;parent.replaceChild(fragment,el);updateDomSelection(first?.nodeType===1?first:parent);
  }),mutable&&!rootProtected);
  action('Editar HTML interior',()=>markupDialog('Editar HTML interior',el.innerHTMLBounded(4000,100000),value=>{
    checked();const fragment=checkedFragment(value);el.replaceChildren(fragment);expanded.add(el.uid);updateDomSelection(el);
  }),canContain);
  action('Editar texto',()=>markupDialog('Editar texto',el.textContent,value=>{checked();if(value.length>100000)throw Error('Texto demasiado largo.');el.textContent=value;updateDomSelection(el);}),canContain);
  action('Añadir nodo hijo…',()=>markupDialog('Añadir nodo hijo','<div></div>',value=>{
    checked();const fragment=checkedFragment(value);el.appendChild(fragment);expanded.add(el.uid);updateDomSelection(el);
  }),canContain);
  action('Duplicar nodo',()=>{checked();checkedFragment(el.outerHTMLBounded(4000,100000));const clone=el.cloneNode(true);el.parentNode.insertBefore(clone,el.nextSibling);updateDomSelection(clone);},mutable&&!rootProtected);
  action('Eliminar nodo',()=>{checked();const parent=el.parentNode;parent.removeChild(el);updateDomSelection(parent);},mutable&&!rootProtected);
  action(attribute?'Editar atributo '+attribute:'Añadir atributo…',()=>markupDialog(attribute?'Editar atributo '+attribute:'Añadir atributo (nombre=valor)',attribute?(el.getAttribute(attribute)??''):'class=',value=>{
    checked();if(attribute)applyAttribute(el,attribute,value);else{const i=value.indexOf('=');if(i<1)throw Error('Usa nombre=valor.');applyAttribute(el,value.slice(0,i).trim(),value.slice(i+1));}updateDomSelection(el);
  }),mutable);
  if(attribute) action('Eliminar atributo '+attribute,()=>{checked();el.removeAttribute(attribute);updateDomSelection(el);},mutable);
  action('Editar clases…',()=>markupDialog('Editar clases',el.getAttribute('class')??'',value=>{checked();applyAttribute(el,'class',value);updateDomSelection(el);}),mutable);
  if(attribute)action('Copiar valor de '+attribute,()=>copy(el.getAttribute(attribute)??''));
  action('Copiar atributos',()=>copy([...el._attrs].map(([name,value]:[string,string])=>name+'="'+value.replace(/&/g,'&amp;').replace(/"/g,'&quot;')+'"').join(' ')));
  action('Copiar HTML interior',()=>copy(el.innerHTMLBounded(4000,100000)));
  action('Copiar HTML exterior',()=>copy(el.outerHTMLBounded(4000,100000)));
  action('Copiar selector CSS',()=>copy(selectorFor(el)));
  const paste=async(where:'inner'|'outer'|'before'|'after'|'child')=>{
    const markup=await navigator.clipboard.readText();checked();const fragment=checkedFragment(markup);
    const parent=el.parentNode,first=fragment.firstChild;
    if(where==='inner')el.replaceChildren(fragment);
    else if(where==='child')el.appendChild(fragment);
    else if(where==='outer')parent.replaceChild(fragment,el);
    else parent.insertBefore(fragment,where==='before'?el:el.nextSibling);
    expanded.add(el.uid);updateDomSelection(where==='outer'?(first?.nodeType===1?first:parent):el);
  };
  action('Pegar HTML interior',()=>paste('inner'),canContain);
  action('Pegar HTML exterior',()=>paste('outer'),mutable&&!rootProtected);
  action('Pegar antes',()=>paste('before'),!rootProtected);
  action('Pegar después',()=>paste('after'),!rootProtected);
  action('Pegar como último hijo',()=>paste('child'),canContain);
  action('Desplazar hasta el nodo',()=>{engine!.flushLayout();engine!.scrollElementIntoView(el,{block:'center',inline:'nearest',behavior:'instant'});});
  action('Usar en consola',async()=>{
    const language=consoleLanguage.value as 'javascript'|'lua';
    if(!await engine!.storeConsoleSelection(language,el,isPlayground&&hasManualJs()))throw Error('Selecciona un runtime disponible en la consola.');
    setTab('console');consoleCommand.value=language==='lua'?'selectedElement':'$0';resizePrompt();consoleCommand.focus();
    consoleOutput.scrollTop=consoleOutput.scrollHeight;
  });
  action('Expandir subárbol',()=>{expanded.add(el.uid);let count=0;for(const node of el.descendants()){if(++count>900)break;if(node.nodeType===1)expanded.add(node.uid);}buildTree();});
  action('Contraer subárbol',()=>{expanded.delete(el.uid);for(const node of el.descendants())expanded.delete(node.uid);buildTree();});
  const limitations=document.createElement('small');limitations.textContent='Breakpoints, estados forzados y captura de nodo: aún no disponibles.';menu.append(limitations);
  menu.addEventListener('keydown',event=>{
    const buttons=[...menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    if(event.key==='Escape'||event.key==='Tab'){closeTreeMenu();if(event.key==='Escape')event.preventDefault();return;}
    if(['ArrowUp','ArrowDown','Home','End'].includes(event.key)){
      event.preventDefault();const i=buttons.indexOf(document.activeElement as HTMLButtonElement);
      buttons[event.key==='Home'?0:event.key==='End'?buttons.length-1:(i+(event.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus();
    }
  });
  menu.style.left='0';menu.style.top='0';document.body.append(menu);openTreeMenu=menu;
  const box=menu.getBoundingClientRect();menu.style.left=Math.max(4,Math.min(x,window.innerWidth-box.width-4))+'px';menu.style.top=Math.max(4,Math.min(y,window.innerHeight-box.height-4))+'px';
  menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
}

function buildTree() {
  if(domTreeEl.querySelector('.tree-inline-editor')||openTreeMenu)return;
  const tree = engine?.serializeDom();
  domTreeEl.replaceChildren();
  if (!tree) {
    domTreeEl.innerHTML = '<div class="empty">Cargando documento…</div>';
    return;
  }
  let count = 0;
  const voidTags = new Set(['area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr']);
  const markupText = (value: string) => value.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const visit = (node: any, depth: number) => {
    if (!node) return;
    count++;
    if ((count > 900 || depth > 14) && !selectedPath.has(node.uid)) return;
    if (node.type === 'text') {
      const row = document.createElement('div');
      row.className = 'tree-row';
      row.style.paddingLeft = `${6 + depth * 12}px`;
      const text = document.createElement('span');
      text.className = 'tree-text';
      text.textContent = markupText(String(node.text));
      row.classList.add('tree-text-row');
      row.dataset.textUid=String(node.uid);
      row.tabIndex=0;row.setAttribute('role','button');row.setAttribute('aria-label','Editar texto');
      const edit=()=>{const live=findNodeByUid(node.uid);if(live)editTreeText(text,live);};
      row.addEventListener('dblclick',edit);row.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();edit();}});
      row.appendChild(text);
      domTreeEl.appendChild(row);
      return;
    }
    const row = document.createElement('div');
    row.tabIndex=0;row.setAttribute('role','button');
    row.className = 'tree-row';
    row.dataset.uid = String(node.uid);
    if (node.uid === selectedUid) { row.classList.add('selected'); row.setAttribute('aria-current', 'true'); }
    row.style.paddingLeft = `${6 + depth * 12}px`;
    const hasKids = node.children?.length > 0;
    const textOnly = hasKids && node.children.every((child: any) => child.type === 'text');
    const expandable = hasKids && !textOnly;
    const tagName = String(node.tag).toLowerCase();
    const isVoid = voidTags.has(tagName);
    const caret = document.createElement('span');
    caret.className = 'tree-comment';
    caret.textContent = expandable ? (expanded.has(node.uid) ? '▾ ' : '▸ ') : '· ';
    caret.style.color = '#52525b';
    const tag = document.createElement('span');
    tag.className = 'tree-tag';
    tag.textContent = `<${tagName}`;
    const close = document.createElement('span');
    close.className = 'tree-tag';
    close.textContent = '>';
    row.append(caret, tag);
    if (node.id !== undefined) {
      const id = document.createElement('span');
      id.className = 'tree-id';
      id.textContent = ' id="' + markupText(String(node.id)).replace(/"/g,'&quot;') + '"';
      id.dataset.attribute='id';row.appendChild(id);
    }
    if (node.classValue !== undefined) {
      const cls = document.createElement('span');
      cls.className = 'tree-class';
      cls.textContent = ' class="' + markupText(String(node.classValue)).replace(/"/g,'&quot;') + '"';
      cls.dataset.attribute='class';row.appendChild(cls);
    }
    for (const attr of node.attrs ?? []) {
      const attribute = document.createElement('span');
      attribute.className = 'tree-class';
      attribute.textContent = ' ' + attr.name + '="' + markupText(String(attr.value)).replace(/"/g,'&quot;') + '"';
      attribute.dataset.attribute=attr.name;row.appendChild(attribute);
    }
    row.appendChild(close);
    const endTag = () => {
      const end = document.createElement('span');
      end.className = 'tree-tag tree-end-tag';
      end.textContent = '</' + tagName + '>';
      return end;
    };
    // Text-only elements are markup on one row even when selected/revealed.
    // Avoid giant inline script/style rows; their full text remains available
    // in the tooltip, while normal h1/p text keeps actual content.
    if (textOnly && !isVoid) {
      const text = document.createElement('span');
      text.className = 'tree-text';
      const full = markupText(node.children.map((child: any) => child.text).join(''));
      const largeCode=['script','style'].includes(tagName);
      const limit=largeCode?240:2400;
      text.textContent = full.length > limit ? full.slice(0,limit) + '…' : full;
      text.title = full;
      text.dataset.editText='true';
      if(!largeCode){
        row.classList.add('tree-content-row');
        if(full.includes('\n')){row.classList.add('tree-multiline');text.classList.add('tree-block-text');}
      }
      row.append(text, endTag());
    } else if (!isVoid && (!expandable || !expanded.has(node.uid))) {
      if (expandable) {
        const ellipsis = document.createElement('span'); ellipsis.className='tree-text'; ellipsis.textContent='…'; row.appendChild(ellipsis);
      }
      row.appendChild(endTag());
    }
    if (node.box) {
      const box = document.createElement('span');
      box.className = 'tree-box';
      box.textContent = `${node.box.w}×${node.box.h}`;
      row.appendChild(box);
    }
    row.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      if (expandable && target === caret) {
        if (expanded.has(node.uid)) expanded.delete(node.uid); else expanded.add(node.uid);
        buildTree();
        return;
      }
      if (expandable) expanded.add(node.uid);
      selectElement(node.uid,true);
    });
    row.addEventListener('dblclick',event=>{
      const target=event.target as HTMLElement,el=findElementByUid(node.uid);
      if(!el)return;
      if(target.dataset.attribute){event.stopPropagation();editTreeAttribute(target,el,target.dataset.attribute);}
      else if(target.dataset.editText){event.stopPropagation();editTreeText(target,el);}
    });
    row.addEventListener('contextmenu',event=>{
      event.preventDefault();const el=findElementByUid(node.uid);if(el)showTreeMenu(el,event.clientX,event.clientY,(event.target as HTMLElement).dataset.attribute);
    });
    row.addEventListener('keydown',event=>{
      if(event.target!==row)return;
      if(event.key==='ContextMenu'||(event.shiftKey&&event.key==='F10')){
        event.preventDefault();const el=findElementByUid(node.uid),rect=row.getBoundingClientRect();if(el)showTreeMenu(el,rect.left,rect.bottom);
      }else if(event.key==='Enter'||event.key===' '){event.preventDefault();selectElement(node.uid,true);}
      else if(event.key==='ArrowRight'&&expandable){expanded.add(node.uid);buildTree();domTreeEl.querySelector<HTMLElement>('[data-uid="'+node.uid+'"]')?.focus();}
      else if(event.key==='ArrowLeft'&&expandable){expanded.delete(node.uid);buildTree();domTreeEl.querySelector<HTMLElement>('[data-uid="'+node.uid+'"]')?.focus();}
    });
    domTreeEl.appendChild(row);
    if (expandable && expanded.has(node.uid)) {
      for (const child of node.children ?? []) visit(child, depth + 1);
      if (!isVoid) {
        const closing = document.createElement('div');
        closing.className = 'tree-row tree-closing';
        closing.dataset.closingUid = String(node.uid);
        closing.style.paddingLeft = `${22 + depth * 12}px`;
        closing.appendChild(endTag());
        domTreeEl.appendChild(closing);
      }
    }
  };
  visit(tree, 0);
}

// ---------------------------------------------------------------------------
// Panel de estilos
// ---------------------------------------------------------------------------
function renderStyles(el: any) {
  const info = engine!.getComputedStyleInfo(el);
  const computedWasOpen = !!stylesOutput.querySelector<HTMLDetailsElement>('#computed-styles')?.open;
  stylesOutput.replaceChildren();
  if (!info) {
    stylesOutput.innerHTML = '<div class="empty">Sin información de estilos.</div>';
    return;
  }
  const label = `<${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${el.classList?.value ? `.${el.classList.value.trim().split(/\s+/).join('.')}` : ''}>`;

  const head = document.createElement('div');
  head.className = 'style-card';
  const headTitle = document.createElement('h4');
  headTitle.textContent = label;
  head.appendChild(headTitle);
  const note = document.createElement('div');
  note.className = 'muted';
  note.style.fontSize = '11px';
  note.textContent = 'Valores calculados por el motor.';
  head.appendChild(note);
  stylesOutput.appendChild(head);

  if (info.box) {
    const card = document.createElement('div');
    card.className = 'style-card';
    const title = document.createElement('h4');
    title.textContent = 'Box model';
    const grid = document.createElement('div');
    grid.className = 'box-grid';
    const rows: Array<[string, string]> = [
      ['posición', `${info.box.x}, ${info.box.y}`],
      ['tamaño', `${Math.round(info.box.width)} × ${Math.round(info.box.height)}`],
      ['margin', info.box.margin.map(fmtPx).join(' ')],
      ['padding', info.box.padding.map(fmtPx).join(' ')],
      ['border', info.box.border.map(fmtPx).join(' ')],
    ];
    for (const [k, v] of rows) {
      const key = document.createElement('span');
      key.className = 'muted';
      key.textContent = k;
      const value = document.createElement('span');
      value.textContent = v;
      grid.append(key, value);
    }
    card.append(title, grid);
    stylesOutput.appendChild(card);
  }

  // Inline styles are directly editable in the live Aurora document. Computed
  // values remain read-only because they are outputs of the cascade.
  const inlineCard = document.createElement('div');
  inlineCard.className = 'style-card';
  const inlineHead = document.createElement('div');
  inlineHead.className='rule-head';
  const inlineTitle = document.createElement('h4');
  inlineTitle.textContent = 'element.style {';
  inlineHead.append(inlineTitle);
  inlineCard.appendChild(inlineHead);
  const editStatus = document.createElement('div');
  editStatus.className = 'style-edit-status';
  editStatus.setAttribute('role', 'status');
  const refreshStyles = () => {
    const scrollTop = $('#tab-styles').scrollTop;
    renderStyles(el);
    $('#tab-styles').scrollTop = scrollTop;
  };
  const statusLabels: Record<string,string> = {
    winning:'Aplicada', overridden:'Sobrescrita por la cascada', partial:'Aplicada parcialmente (shorthand)',
    inherited:'Hereda el valor', initial:'Restablece el valor inicial', rollback:'Reanuda una capa/origen anterior',
    invalid:'No aplicada por la validación del motor', unknown:'Sin procedencia verificada',
  };
  const markStatus = (row: HTMLElement, status: string) => {
    row.dataset.cascadeStatus = status;
    row.title = statusLabels[status] ?? statusLabels.unknown;
    if (!['winning','overridden'].includes(status)) {
      const badge = document.createElement('span');
      badge.className = 'decl-status';
      badge.textContent = statusLabels[status] ?? statusLabels.unknown;
      row.appendChild(badge);
    }
  };
  const editField = (name: string, initial: string, status: string, save: (property: string, input: string) => boolean) => {
    const row = document.createElement('div');
    row.className = 'decl';
    const property = document.createElement('input');
    property.className = 'decl-prop decl-edit decl-property-edit';
    property.setAttribute('aria-label', 'Editar nombre de ' + name);
    property.value = name;
    property.spellcheck = false;
    const colon = document.createElement('span'); colon.className='decl-colon'; colon.textContent=':';
    const value = document.createElement('input');
    value.className = 'decl-value decl-edit';
    value.setAttribute('aria-label', 'Editar ' + name);
    value.value = initial;
    value.spellcheck = false;
    const commit = () => {
      if (property.value === name && value.value === initial) return;
      if (save(property.value.trim(), value.value)) refreshStyles();
      else {
        value.setAttribute('aria-invalid', 'true');
        editStatus.textContent = 'No se pudo aplicar esta declaración. Corrige el valor e inténtalo de nuevo.';
      }
    };
    for (const input of [property,value]) {
      const fit=()=>input.style.setProperty('--text-ch',Math.max(2,Math.min(input.value.length+1,80))+'ch');
      fit();input.addEventListener('input',fit);
      input.addEventListener('change', commit);
      input.addEventListener('keydown', event => {
        if (event.key === 'Enter') { event.preventDefault(); input.blur(); }
        if (event.key === 'Escape') { property.value=name; value.value = initial; input.blur(); }
      });
    }
    row.append(property, colon, value);
    markStatus(row,status);
    return row;
  };
  const saveInline = (name: string, raw: string) => {
    if (findElementByUid(el.uid) !== el || !/^--[\w-]+$|^-?[a-zA-Z][\w-]*$/.test(name)) return false;
    const important = /!\s*important\s*$/i.test(raw);
    const value = raw.replace(/!\s*important\s*$/i, '').trim();
    if (value && !isValidDeclarationValue(name, value)) return false;
    if (value) el.style.setProperty(name, value, important ? 'important' : '');
    else el.style.removeProperty(name);
    return true;
  };
  for (const declaration of info.inline) {
    const {prop:name,value:initial,status} = declaration;
    inlineCard.appendChild(editField(name, initial, status, (property,value) => {
      if (!saveInline(property,value)) return false;
      if (property !== name) el.style.removeProperty(name);
      return true;
    }));
  }
  let addFormSerial=0;
  const addDeclaration = (selector: string, save: (property:string,value:string)=>boolean, header: HTMLElement) => {
    const add = document.createElement('form');
    add.className = 'decl decl-add';
    add.setAttribute('aria-label','Añadir CSS a ' + selector);
    add.id='decl-add-'+(++addFormSerial);add.hidden=true;
    const toggle=document.createElement('button');toggle.type='button';toggle.className='rule-add-toggle';
    toggle.textContent='+';toggle.title='Añadir propiedad';toggle.setAttribute('aria-label','Añadir propiedad a '+selector);
    toggle.setAttribute('aria-controls',add.id);toggle.setAttribute('aria-expanded','false');header.append(toggle);
    const newName = document.createElement('input');
    const suffix = selector === 'element.style' ? '' : ' en ' + selector;
    newName.placeholder = 'propiedad';
    newName.setAttribute('aria-label', 'Nueva propiedad CSS' + suffix);
    newName.spellcheck = false;
    const colon=document.createElement('span');colon.className='decl-colon';colon.textContent=':';
    const newValue = document.createElement('input');
    newValue.placeholder = 'valor';
    newValue.setAttribute('aria-label', 'Nuevo valor CSS' + suffix);
    newValue.spellcheck = false;
    const semi=document.createElement('span');semi.className='decl-colon';semi.textContent=';';
    const addButton = document.createElement('button');
    addButton.type = 'submit';
    addButton.className = 'ghost';
    addButton.textContent = '+';
    addButton.setAttribute('aria-label', 'Añadir declaración' + suffix);
    add.append(newName, colon, newValue, semi, addButton);
    add.addEventListener('submit', event => {
      event.preventDefault();
      if (newValue.value.trim() && save(newName.value.trim(), newValue.value)) refreshStyles();
      else {
        newValue.setAttribute('aria-invalid','true');
        editStatus.textContent = 'Escribe una propiedad y un valor CSS válidos.';
      }
    });
    const setOpen=(open:boolean)=>{
      add.hidden=!open;toggle.setAttribute('aria-expanded',String(open));
      if(open)newName.focus();
      else {newName.value='';newValue.value='';newValue.removeAttribute('aria-invalid');toggle.focus();}
    };
    toggle.addEventListener('click',()=>setOpen(add.hidden));
    add.addEventListener('keydown',event=>{
      if(event.key==='Escape'&&!event.isComposing){event.preventDefault();setOpen(false);}
    });
    newValue.addEventListener('input',()=>newValue.removeAttribute('aria-invalid'));
    return add;
  };
  const closingBrace=()=>{const brace=document.createElement('span');brace.className='rule-brace';brace.textContent='}';return brace;};
  inlineCard.classList.add('inline-rule');
  inlineCard.append(addDeclaration('element.style',saveInline,inlineHead),closingBrace());
  stylesOutput.append(inlineCard,editStatus);

  const rulesCard = document.createElement('div');
  rulesCard.className = 'style-card';
  const rulesTitle = document.createElement('h4');
  rulesTitle.textContent = 'Reglas aplicadas';
  rulesCard.appendChild(rulesTitle);
  if (!info.rules?.length) {
    const empty = document.createElement('div');
    empty.className = 'muted';
    empty.textContent = 'Ninguna regla coincide.';
    rulesCard.appendChild(empty);
  }
  for (const rule of info.rules ?? []) {
    const block = document.createElement('div');
    block.className = 'rule';
    const ruleHead = document.createElement('div');
    ruleHead.className = 'rule-head';
    const selector = document.createElement('span');
    selector.className = 'rule-selector';
    selector.textContent = rule.selectorText;
    const specificity = document.createElement('span');
    specificity.className = 'rule-specificity';
    specificity.textContent = rule.specificity.join(',');
    const brace=document.createElement('span');brace.className='rule-brace';brace.textContent='{';
    const selectorGroup=document.createElement('span');selectorGroup.className='rule-selector-group';
    selectorGroup.append(selector,document.createTextNode(' '),brace);
    const sheet = document.createElement('span');
    sheet.className = 'rule-sheet';
    block.dataset.origin = rule.origin;
    const source=rule.origin === 'ua' ? 'Hoja predeterminada de Aurora · edición temporal' : rule.sheetUrl || 'Estilo del documento';
    sheet.title=source;
    if(rule.origin==='ua')sheet.textContent='Aurora · predeterminada';
    else if(rule.sheetUrl){try {const url=new URL(rule.sheetUrl,location.href);sheet.textContent=url.pathname.split('/').filter(Boolean).pop()||url.hostname;}catch{sheet.textContent=rule.sheetUrl;}}
    else sheet.textContent=source;
    specificity.title='Especificidad: '+specificity.textContent;
    ruleHead.append(selectorGroup,sheet,specificity);
    block.appendChild(ruleHead);
    for (const [declIndex, decl] of rule.declarations.entries()) {
      if (rule.editable) {
        block.appendChild(editField(decl.prop, decl.value + (decl.important ? ' !important' : ''), decl.status,
          (property,value) => findElementByUid(el.uid) === el && engine!.editInspectorRule(el, rule.ruleIndex, declIndex, value, property, rule.identity)));
        continue;
      }
      const line = document.createElement('div');
      line.className = 'decl';
      const prop = document.createElement('span');
      prop.className = 'decl-prop';
      prop.textContent = `${decl.prop}:`;
      const value = document.createElement('span');
      value.className = 'decl-value';
      value.textContent = decl.value + (decl.important ? ' !important' : '');
      line.append(prop, value);
      markStatus(line,decl.status);
      block.appendChild(line);
    }
    if(rule.editable) block.append(addDeclaration(rule.selectorText,(property,value)=>
      findElementByUid(el.uid) === el && engine!.editInspectorRule(el,rule.ruleIndex,rule.declarations.length,value,property,rule.identity,true),ruleHead));
    block.append(closingBrace());
    rulesCard.appendChild(block);
  }
  stylesOutput.appendChild(rulesCard);

  const computedCard = document.createElement('details');
  computedCard.id = 'computed-styles';
  computedCard.open = computedWasOpen;
  computedCard.className = 'style-card';
  const computedTitle = document.createElement('summary');
  computedTitle.textContent = 'Estilos computados';
  computedCard.appendChild(computedTitle);
  for (const [prop, value] of info.computed ?? []) {
    const row = document.createElement('div');
    row.className = 'computed-row';
    const p = document.createElement('span');
    p.className = 'computed-prop';
    p.textContent = `${prop}:`;
    const v = document.createElement('span');
    v.className = 'computed-value';
    v.textContent = String(value);
    row.append(p, v);
    computedCard.appendChild(row);
  }
  stylesOutput.appendChild(computedCard);
}

// ---------------------------------------------------------------------------
// Pestañas y panel
// ---------------------------------------------------------------------------
function setTab(tab: 'console' | 'elements' | 'styles') {
  closeTreeMenu(false);
  if(tab!=='console')closeSuggestions();
  currentTab = tab;
  for (const button of document.querySelectorAll<HTMLButtonElement>('.tabs button[data-tab]')) {
    const active = button.dataset.tab === tab;
    button.setAttribute('aria-selected', String(active));
  }
  $('#tab-console').hidden = tab !== 'console';
  $('#tab-elements').hidden = tab !== 'elements';
  $('#tab-styles').hidden = tab !== 'styles';
  if (tab==='styles' && selectedUid!==null) { const el=findElementByUid(selectedUid); if(el)renderStyles(el); }
  if (tab === 'elements') {
    buildTree();
    requestAnimationFrame(() => {
      if (currentTab !== 'elements') return;
      const selected = domTreeEl.querySelector<HTMLElement>('.tree-row.selected');
      if (!selected) return;
      const scroller = $('#tab-elements');
      const a = selected.getBoundingClientRect(), b = scroller.getBoundingClientRect();
      if (a.top < b.top) scroller.scrollTop -= b.top - a.top;
      else if (a.bottom > b.bottom) scroller.scrollTop += a.bottom - b.bottom;
    });
  }
}

for (const button of document.querySelectorAll<HTMLButtonElement>('.tabs button[data-tab]')) {
  button.addEventListener('click', () => setTab(button.dataset.tab as any));
}

$('#collapse-button').addEventListener('click', () => {
  panel.classList.add('collapsed');
  const restore = document.createElement('button');
  restore.type = 'button';
  restore.className = 'panel-restore';
  restore.textContent = '◂ herramientas';
  restore.style.cssText = 'position:fixed;right:8px;bottom:8px;z-index:10;padding:6px 10px;border-radius:7px;border:1px solid #33333b;background:#17171b;color:#d4d4d8;font-size:12px';
  restore.addEventListener('click', () => {
    panel.classList.remove('collapsed');
    restore.remove();
  });
  document.body.appendChild(restore);
});

// ---------------------------------------------------------------------------
// Viewport
// ---------------------------------------------------------------------------
function renderPresetOptions(w: number, h: number) {
  viewportPreset.replaceChildren();
  for (const preset of VIEWPORT_PRESETS) {
    const option = document.createElement('option');
    option.value = `${preset.w}x${preset.h}`;
    option.textContent = preset.label;
    viewportPreset.appendChild(option);
  }
  const current = `${w}x${h}`;
  if (!VIEWPORT_PRESETS.some((p) => `${p.w}x${p.h}` === current)) {
    const option = document.createElement('option');
    option.value = current;
    option.textContent = `${w}×${h} (personalizado)`;
    viewportPreset.appendChild(option);
  }
  viewportPreset.value = current;
}

function playgroundViewportSpace() {
  const stage = $('#stage');
  const cs = getComputedStyle(stage);
  const horizontal = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
  const vertical = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
  const caption = getComputedStyle(stageCaption);
  const captionSpace = Math.max(16, stageCaption.offsetHeight) + parseFloat(caption.marginTop) + parseFloat(caption.marginBottom);
  return {width: Math.max(1, Math.floor(stage.clientWidth - horizontal - 1)), height: Math.max(1, Math.floor(stage.clientHeight - vertical - captionSpace - 1))};
}
function fitPlaygroundDisplay() {
  if (!isPlayground || !engine) return;
  const space = playgroundViewportSpace(), {width,height} = engine.viewport;
  const scale = Math.min(1, space.width / width, space.height / height);
  canvas.style.width = `${Math.max(1, Math.floor(width * scale))}px`;
  canvas.style.height = `${Math.max(1, Math.floor(height * scale))}px`;
  stageCaption.textContent = `Aurora · viewport ${width}×${height} · zoom ${Math.round(scale*100)}% · dpr ${engine.dpr}`;
}
function applyViewport(w: number, h: number) {
  const width = Math.max(200, Math.round(w));
  const height = Math.max(200, Math.round(h));
  viewportWidth.value = String(width);
  viewportHeight.value = String(height);
  renderPresetOptions(width, height);
  if (!engine) return;
  const dpr = engine.dpr ?? 1;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  engine.setViewport(width, height);
  updateCaption();
  fitPlaygroundDisplay();
}

function updateCaption() {
  const w = engine?.viewport.width ?? 0;
  const h = engine?.viewport.height ?? 0;
  if (isPlayground) { fitPlaygroundDisplay(); return; }
  stageCaption.textContent = `renderizado por el motor Aurora · canvas ${w}×${h} · dpr ${engine?.dpr ?? 1}`;
}

viewportPreset.addEventListener('change', () => {
  const preset = VIEWPORT_PRESETS.find((p) => `${p.w}x${p.h}` === viewportPreset.value);
  if (preset) applyViewport(preset.w, preset.h);
});
viewportWidth.addEventListener('change', () => applyViewport(parseInt(viewportWidth.value, 10) || 1024, engine?.viewport.height ?? 900));
viewportHeight.addEventListener('change', () => applyViewport(engine?.viewport.width ?? 1440, parseInt(viewportHeight.value, 10) || 700));

// ---------------------------------------------------------------------------
// Carga de documentos
// ---------------------------------------------------------------------------
function comparisonScriptPolicy(value: string): { javascript: boolean; lua: boolean } | undefined {
  if (isPlayground) return undefined;
  if (wispSettings) return { javascript: false, lua: false };
  try {
    const url = new URL(value, location.href);
    const fixture = document.body.dataset.auroraComparisonDefault;
    const noScripts = (fixture && url.origin === location.origin && url.pathname === fixture) ||
      (url.origin === 'https://html.duckduckgo.com' && /^\/html\/?$/.test(url.pathname));
    return { javascript: !noScripts, lua: !noScripts };
  } catch { return undefined; }
}
function submitWispForm(request:NativeFormPostRequest):void {
  const current=engine,backend=wispBackend;
  if(!current?.ready||!backend||wispPostPending||current.pageScripting.javascript||current.pageScripting.lua)return;
  const sourceUrl=current.currentUrl;
  // Only a real input gesture reaches this sink; no guest requestSubmit,
  // synthetic Element.click, automatic resend, password or file transfer.
  wispPostPending=true;
  wispNavigation?.abort();const controller=new AbortController();wispNavigation=controller;
  setLoading(true,'Enviando formulario…');
  void current.loadUrl(request.url,{
    signal:controller.signal,
    documentRequest:()=>backend.requestFormPost({url:request.url,body:request.body,sourceUrl,signal:controller.signal}),
    onDocumentLoaded:()=>{
      documentUrl.value=current.currentUrl;
      announce('Resultado del formulario cargado.');
    },
  }).finally(()=>{wispPostPending=false;if(wispNavigation===controller)setLoading(false);});
}
function loadUrl() {
  if (!engine) return;
  entries.length = 0;
  consoleLines.replaceChildren();
  const empty = document.createElement('div');
  empty.className = 'empty';
  empty.textContent = 'Sin mensajes todavía.';
  consoleLines.appendChild(empty);
  updateConsoleCount();
  setLoading(true, 'Cargando documento…');
  const value = documentUrl.value.trim() || document.body.dataset.auroraComparisonDefault || '/target/index.html';
  const policy = comparisonScriptPolicy(value);
  if (policy) {
    engine.pageScripting = policy;
    engine.mediaFeatures.scripting = policy.javascript || policy.lua ? 'enabled' : 'none';
    updateConsolePolicy();
  }
  if(wispSettings){wispNavigation?.abort();wispNavigation=new AbortController();engine.loadUrl(value,{signal:wispNavigation.signal});}
  else engine.loadUrl(value);
}

$<HTMLFormElement>('#load-form').addEventListener('submit', (event) => {
  event.preventDefault();
  loadUrl();
});

$('#reload-button').addEventListener('click', () => {
  if (!engine) return;
  if(engine.documentRequiresRepost){engine.log('Resultado POST: usa el formulario original para un nuevo envío explícito.','warn','engine');announce('No se reenvía un formulario al recargar.');return;}
  entries.length = 0;
  consoleLines.replaceChildren();
  updateConsoleCount();
  setLoading(true, 'Recargando documento…');
  if(wispSettings){wispNavigation?.abort();wispNavigation=new AbortController();engine.loadUrl(engine.currentUrl,{signal:wispNavigation.signal});}
  else engine.reloadDocument();
});

$<HTMLInputElement>('#file-input').addEventListener('change', async (event) => {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file || !engine) return;
  const text = await file.text();
  entries.length = 0;
  consoleLines.replaceChildren();
  updateConsoleCount();
  await engine.loadDocument(text, `file://${file.name}`);
});

$('#paste-button').addEventListener('click', async () => {
  try {
    const text = await navigator.clipboard.readText();
    if (text && engine) {
      entries.length = 0;
      consoleLines.replaceChildren();
      updateConsoleCount();
      await engine.loadDocument(text, 'clipboard://html');
    }
  } catch {
    engine?.log('No se pudo leer el portapapeles', 'warn', 'engine');
  }
});

$('#clear-console').addEventListener('click', () => {
  entries.length = 0;
  consoleLines.replaceChildren();
  const empty = document.createElement('div');
  empty.className = 'empty';
  empty.textContent = 'Consola limpia.';
  consoleLines.appendChild(empty);
  updateConsoleCount();
});

// ---------------------------------------------------------------------------
// Modo inspección
// ---------------------------------------------------------------------------
inspectButton.addEventListener('click', () => {
  if (!engine) return;
  inspect = !inspect;
  engine.inspectMode = inspect;
  inspectButton.setAttribute('aria-pressed', String(inspect));
  canvas.classList.toggle('inspect', inspect);
  if (!inspect) {
    engine.highlightElement = null;
    engine.requestPaint();
  }
});

canvas.addEventListener('click', (event) => {
  if (!engine || !engine.inspectMode) return;
  const rect = canvas.getBoundingClientRect();
  const dpr = engine.dpr ?? 1;
  const clientX = (event.clientX - rect.left) * (canvas.width / rect.width / dpr);
  const clientY = (event.clientY - rect.top) * (canvas.height / rect.height / dpr);
  const hit = engine.input?.hit({
    clientX,
    clientY,
    docX: clientX + engine.rootScroll.x,
    docY: clientY + engine.rootScroll.y,
  } as any);
  if (hit) {
    selectElement(hit.element.uid);
    event.preventDefault();
    event.stopImmediatePropagation();
  }
}, true);

// ---------------------------------------------------------------------------
// Arranque del motor
// ---------------------------------------------------------------------------
async function boot() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  // ?vw=&vh= fijan el viewport del documento, útil para pruebas y enlaces.
  const params = new URLSearchParams(window.location.search);
  const paramW = parseInt(params.get('vw') ?? '', 10);
  const paramH = parseInt(params.get('vh') ?? '', 10);
  const fit = isPlayground ? playgroundViewportSpace() : null;
  const initialWidth = Number.isFinite(paramW) ? paramW : fit ? Math.max(200, Math.min(1440, fit.width)) : Math.min(1440, Math.max(320, window.innerWidth - 440));
  const initialHeight = Number.isFinite(paramH) ? paramH : fit ? Math.max(200, Math.min(900, fit.height)) : Math.min(900, Math.max(400, window.innerHeight - 130));
  // Expuesto para pruebas y automatización (CDP).
  (window as any).__auroraSetViewport = (w: number, h: number) => applyViewport(w, h);
  const docParam = params.get('doc');
  const docUrl = isPlayground ? 'about:blank' : docParam || document.body.dataset.auroraComparisonDefault || '/target/index.html';
  if(!isPlayground) installWispSettings(wispSettings);
  engine = new RenderEngine({
    canvas,
    networkBackend: wispBackend,
    nativeFormPost: wispBackend ? submitWispForm : undefined,
    viewport: { width: initialWidth, height: initialHeight },
    dpr,
    pageScripting: isPlayground ? { javascript: false, lua: true } : comparisonScriptPolicy(docUrl),
  });
  (window as any).__ENGINE__ = engine;
  if(wispBackend){installWispScriptConsent(engine,wispBackend);installWispTrustedRequest(wispBackend);}

  installGuestColorScheme(engine);
  const parserModule = await import('../engine/html/parser');
  (window as any).__auroraParse = (html: string) => parserModule.HTMLParser.parseDocument(html).getDocument();
  (window as any).__auroraParseCSS = parseStylesheet;
  const eventsModule = await import('../engine/events/events');
  (window as any).__auroraEvents = { dispatchEvent: eventsModule.dispatchEvent, EngineEvent: eventsModule.EngineEvent };

  engine.on('console', (entry: ConsoleEntry) => appendConsole(entry));
  engine.on('status-changed', (s: string) => setStatus(s));
  engine.on('ready', () => {
    manualJsDocument = null;
    if(consoleConsent.open)consoleConsent.close('cancel');
    domTreeEl.replaceChildren();
    closeTreeMenu(false);
    closeSuggestions();
    historyPosition = activeHistory()?.length ?? 0;
    selectElement(null);
    updateConsolePolicy();
    setStatus('listo');
    setLoading(false);
    buildTree();
    updateCaption();
    announce('Documento renderizado por el motor propio.');
  });
  engine.on('fps', (v: number) => {
    const stats = engine?.paintEngine?.stats;
    setStatus(`listo · ${v} fps${stats ? ` · paint ${stats.timeMs.toFixed(1)}ms · ${stats.boxes} cajas · ${stats.runs} runs` : ''}`);
  });
  engine.on('dom-changed', () => {
    if (currentTab === 'elements') setTimeout(buildTree, 60);
  });
  engine.on('load-error', (msg: string) => {
    setLoading(false);
    setStatus('error de carga');
    engine?.log(msg, 'error', 'engine');
  });

  documentUrl.value = docUrl;
  $('#reference-link').setAttribute('href', docUrl);

  renderPresetOptions(initialWidth, initialHeight);
  applyViewport(initialWidth, initialHeight);
  updateConsoleCount();
  if(isPlayground)consoleLanguage.value='lua';
  updateConsolePolicy();
  updateConsoleLoop();
  if (isPlayground) {
    (window as any).__auroraFitPlayground = () => {const space=playgroundViewportSpace();applyViewport(space.width,space.height);};
    const observer=new ResizeObserver(fitPlaygroundDisplay);
    observer.observe($('#stage'));
    window.addEventListener('beforeunload', () => observer.disconnect(), {once:true});
    (window as any).__auroraRunPlayground = async (source: string, mode: 'lua'|'javascript'|'static' = 'lua', comparison: string | null = null, luaSources: Readonly<Record<string,string>> | null = null, jsSources: Readonly<Record<string,string>> | null = null) => {
      if (mode !== 'lua' && mode !== 'javascript' && mode !== 'static') throw new Error('Modo de proyecto inválido.');
      const root = new URL('.', window.location.href);
      if (comparison !== null && !/^target\/(?:[\w-]+\/)*[\w.-]+\.html?$/i.test(comparison)) throw new Error('Origen de comparación inválido.');
      const documentUrl = new URL(comparison ?? 'playground.html', root);
      if (documentUrl.origin !== root.origin || !documentUrl.pathname.startsWith(root.pathname)) throw new Error('Origen de comparación inválido.');
      if(luaSources&&(comparison!=='target/lua-polyglot.html'||mode!=='lua'))throw new Error('Fuentes externas no autorizadas para este proyecto.');
      if(jsSources&&comparison==='target/media-test/mse.html'&&(Object.keys(jsSources).length!==1||typeof jsSources['mse-fixture.js']!=='string'))throw new Error('Fixture MSE local no autorizado.');
      if(jsSources&&comparison==='target/graphics-webgl.html'&&(Object.keys(jsSources).length!==1||typeof jsSources['graphics-webgl.js']!=='string'))throw new Error('Script WebGL local no autorizado.');
      if(jsSources&&comparison==='target/graphics-webgpu.html'&&(Object.keys(jsSources).length!==1||typeof jsSources['graphics-webgpu.js']!=='string'))throw new Error('Script WebGPU local no autorizado.');
      const adaptivePages=['target/media-test/adaptive-dash.html','target/media-test/adaptive-hls.html'];
      if(jsSources&&adaptivePages.includes(comparison??'')&&(Object.keys(jsSources).length!==1||typeof jsSources['adaptive-player.js']!=='string'))throw new Error('Script adaptativo local no autorizado.');
      if(jsSources&&(!['target/graphics-demo.html','target/graphics-webgl.html','target/graphics-webgpu.html','target/index.html','target/media-test/mse.html',...adaptivePages].includes(comparison??'')||mode!=='javascript'))throw new Error('Fuentes externas no autorizadas para este proyecto.');
      engine!.pageScripting = {javascript:mode==='javascript',lua:mode==='lua'};
      engine!.mediaFeatures.scripting = mode==='static'?'none':'enabled';
      consoleLanguage.value=mode==='javascript'?'javascript':'lua';
      updateConsolePolicy();
      entries.length = 0;
      consoleLines.replaceChildren();
      updateConsoleCount();
      selectElement(null);
      setLoading(true, mode==='static'?'Preparando vista sin scripts…':mode==='lua'?'Ejecutando HTML, CSS y Lua…':'Ejecutando HTML, CSS y JavaScript…');
      try {
        await engine!.loadDocument(source, documentUrl.href, {...(luaSources?{luaSourceOverrides:luaSources}:{}),...(jsSources?{javascriptSourceOverrides:jsSources}:{})});
      } catch (error: any) {
        engine!.log(error?.message ?? String(error), 'error', 'engine');
        setStatus('error de ejecución');
      } finally { setLoading(false); }
    };
    setLoading(false);
    window.dispatchEvent(new Event('aurora-playground-ready'));
    return;
  }
  setLoading(true, 'Cargando documento y recursos…');
  await engine.loadUrl(docUrl);
}

let frames = 0;
let lastFpsTime = 0;
function updateConsoleLoop() {
  requestAnimationFrame((t) => {
    frames++;
    if (!lastFpsTime) lastFpsTime = t;
    if (t - lastFpsTime >= 1000) {
      const fps = Math.round((frames * 1000) / (t - lastFpsTime));
      frames = 0;
      lastFpsTime = t;
      const stats = engine?.paintEngine?.stats;
      if (engine?.ready) {
        setStatus(`listo · ${fps} fps${stats ? ` · paint ${stats.timeMs.toFixed(1)}ms · ${stats.boxes} cajas · ${stats.runs} runs` : ''}`);
      }
      if (currentTab === 'elements') buildTree();
    }
    updateConsoleLoop();
  });
}

window.addEventListener('beforeunload', () => engine?.destroy());

boot().catch((err) => {
  console.error(err);
  setLoading(false);
  setStatus('error de arranque');
});
