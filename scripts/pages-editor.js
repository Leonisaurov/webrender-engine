import { basicSetup, EditorView } from 'codemirror';
import { EditorState, Prec } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { StreamLanguage, HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { javascript } from '@codemirror/lang-javascript';
import { lua } from '@codemirror/legacy-modes/mode/lua';
import { autocompletion, completionStatus, acceptCompletion } from '@codemirror/autocomplete';
import { indentWithTab } from '@codemirror/commands';
import { tags as t } from '@lezer/highlight';

const theme = EditorView.theme({
  '&': {color:'#e3def9',backgroundColor:'#101018',fontSize:'13px'},
  '.cm-content': {fontFamily:'ui-monospace,SFMono-Regular,Consolas,monospace',lineHeight:'1.6',padding:'10px 0',caretColor:'#e3def9'},
  '.cm-gutters': {backgroundColor:'#161622',color:'#77748c',borderRight:'1px solid #2b293b'},
  '.cm-activeLine,.cm-activeLineGutter': {backgroundColor:'#28243a'},
  '.cm-selectionBackground,&.cm-focused .cm-selectionBackground,::selection': {backgroundColor:'#504675 !important'},
  '.cm-cursor,.cm-dropCursor': {borderLeftColor:'#e3def9'},
  '.cm-tooltip': {backgroundColor:'#211e31',color:'#e3def9',border:'1px solid #514b6e'},
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': {backgroundColor:'#514275',color:'#fff'},
  '.cm-matchingBracket': {backgroundColor:'#514675',outline:'1px solid #a99bea'},
  '.cm-scroller': {overflow:'auto'},
  '&.cm-focused': {outline:'1px solid #a194fe',outlineOffset:'-1px'}
},{dark:true});
const palette = HighlightStyle.define([
  {tag:[t.keyword,t.operatorKeyword,t.controlKeyword,t.definitionKeyword],color:'#c5a5ff'},
  {tag:[t.string,t.special(t.string),t.attributeValue],color:'#a7e3bd'},
  {tag:[t.comment,t.lineComment,t.blockComment],color:'#85819a',fontStyle:'italic'},
  {tag:[t.number,t.bool,t.atom],color:'#f4b989'},
  {tag:[t.tagName,t.angleBracket],color:'#f1a0c4'},
  {tag:[t.attributeName,t.propertyName],color:'#8fc7f6'},
  {tag:[t.function(t.variableName),t.function(t.propertyName),t.definition(t.variableName)],color:'#9cdded'},
  {tag:[t.variableName,t.name],color:'#e3def9'},
  {tag:[t.punctuation,t.bracket,t.operator],color:'#bfb7e0'}
]);
const luaGlobals=['and','break','do','else','elseif','end','false','for','function','goto','if','in','local','nil','not','or','repeat','return','then','true','until','while','assert','collectgarbage','error','ipairs','next','pairs','pcall','print','rawequal','rawget','rawlen','rawset','select','setmetatable','getmetatable','tonumber','tostring','type','xpcall','coroutine','math','string','table','utf8','document','window','task','setTimeout','clearTimeout','setInterval','clearInterval','requestAnimationFrame','cancelAnimationFrame'];
const methods={
  document:['getElementById','querySelector','querySelectorAll','createElement','createElementNS','createTextNode','createDocumentFragment','getElementsByTagName','getElementsByClassName','addEventListener','removeEventListener','elementFromPoint'],
  element:['addEventListener','removeEventListener','appendChild','removeChild','replaceChild','insertBefore','contains','cloneNode','querySelector','querySelectorAll','getAttribute','setAttribute','removeAttribute','hasAttribute','matches','closest','getBoundingClientRect','getClientRects','click'],
  window:['addEventListener','removeEventListener','dispatchEvent','scrollTo','scrollBy','getComputedStyle','matchMedia'],
  math:['abs','ceil','floor','max','min','random','sqrt','sin','cos','tan','pi'],
  string:['byte','char','find','format','gmatch','gsub','len','lower','match','rep','sub','upper'],
  table:['concat','insert','move','pack','remove','sort','unpack'],
  task:['wait','await'],
  coroutine:['create','resume','running','status','wrap','yield']
};
const properties=['textContent','innerHTML','outerHTML','value','checked','style','classList','dataset','id','tagName','children','parentElement','scrollTop','scrollLeft','documentElement','body','head','title'];
function luaComplete(context){
  const member=context.matchBefore(/([A-Za-z_]\w*)([:.])[A-Za-z_]*$/);
  if(member){const [,name,separator]=member.text.match(/^([A-Za-z_]\w*)([:.])/);const start=member.from+name.length+1;const list=methods[name]||(separator===':'?methods.element:properties);return {from:start,options:list.map(label=>({label,type:separator===':'?'method':'property'})),validFor:/^\w*$/};}
  const word=context.matchBefore(/[A-Za-z_]\w*$/);
  if(!word&&!context.explicit)return null;
  const locals=[...context.state.doc.sliceString(0,Math.min(context.pos,30000)).matchAll(/\blocal\s+(?:function\s+)?([A-Za-z_]\w*)/g)].map(m=>m[1]);
  const names=[...new Set([...luaGlobals,...locals])];
  return {from:word?.from??context.pos,options:names.map(label=>({label,type:luaGlobals.includes(label)?'keyword':'variable'})),validFor:/^\w*$/};
}
export function setupCodeEditor({mount,fields,onChange,onRun}){
  const languages={html:html(),css:css(),lua:StreamLanguage.define(lua),javascript:javascript()};
  const states={}; let active='html',view;
  function extensions(lang){return [basicSetup,theme,syntaxHighlighting(palette),EditorView.lineWrapping,languages[lang],...(lang==='lua'?[autocompletion({override:[luaComplete]})]:[]),EditorView.contentAttributes.of({'aria-label':`Editor ${lang.toUpperCase()}`,'spellcheck':'false'}),Prec.highest(keymap.of([{key:'Mod-Enter',run:()=>{onRun();return true;}},{key:'Tab',run:v=>completionStatus(v.state)==='active'?acceptCompletion(v):indentWithTab.run(v)}, {key:'Shift-Tab',run:indentWithTab.shift}])),EditorView.updateListener.of(update=>{if(update.docChanged){fields[lang].value=update.state.doc.toString();onChange();}})];}
  function make(lang){return EditorState.create({doc:fields[lang].value,extensions:extensions(lang)});}
  for(const lang of Object.keys(fields))fields[lang].hidden=true;
  states.html=make('html');view=new EditorView({state:states.html,parent:mount});
  function select(lang,focus=false){if(lang!==active){states[active]=view.state;active=lang;view.setState(states[lang]??(states[lang]=make(lang)));}mount.setAttribute('aria-labelledby',`play-tab-${lang}`);if(focus)view.focus();}
  function replaceAll(preferred=active){for(const lang of Object.keys(fields))delete states[lang];if(fields[preferred])active=preferred;states[active]=make(active);view.setState(states[active]);}
  function syncField(lang){const value=fields[lang].value;if(lang===active){if(view.state.doc.toString()!==value){view.dispatch({changes:{from:0,to:view.state.doc.length,insert:value}});return true;}}else if(states[lang]&&states[lang].doc.toString()!==value){delete states[lang];}return false;}
  function gotoLine(number){const line=view.state.doc.line(Math.max(1,Math.min(view.state.doc.lines,Math.round(number)||1)));view.dispatch({selection:{anchor:line.from},effects:EditorView.scrollIntoView(line.from,{y:'center'})});view.focus();}
  return {select,replaceAll,syncField,gotoLine};
}
