// Real CDP text input/composition, with native editable control as oracle.
// A canvas without an editable bridge is a measured capability block, not
// evidence that the guest composition API passed or that Chromium is broken.
import {driveInput,inputVerdict} from './interaction-policy.mjs';
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const html='<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:white}#field{position:absolute;left:20px;top:20px;width:200px;height:30px;box-sizing:border-box}</style><input id="field" autocomplete="off"><script>const field=document.getElementById("field"),events=[];for(const type of ["compositionstart","compositionupdate","compositionend","beforeinput","input"])field.addEventListener(type,e=>events.push([e.type,e.data??null,e.inputType??null,e.isComposing??null]));globalThis.__labInputRead=()=>[document.activeElement?.id,field.value,events];</script>';
const make=(id,mode,text)=>({id,spec:'UI Events / Input Events',module:'interaction/ime',suite:'local-ime',kind:'device-composition',mode,html,actions:[{type:'click',x:50,y:35}],text,foreground:true});
export const compositionCases=[make('ime-unicode-insert','insert','é🙂'),make('ime-japanese-compose','composition','日本')];
export function imePlan(t){
 if(t.mode==='insert'&&t.text==='é🙂')return [{method:'Input.insertText',params:{text:t.text}}];
 if(t.mode==='composition'&&t.text==='日本')return [{method:'Input.imeSetComposition',params:{text:'に',selectionStart:1,selectionEnd:1}},{method:'Input.imeSetComposition',params:{text:'日本',selectionStart:2,selectionEnd:2}},{method:'Input.insertText',params:{text:t.text}}];
 throw Error('unreviewed composition plan');
}
export async function driveIme(page,t,side,evalGuest){
 const initial=await driveInput(page,t,side,evalGuest);
 const focus=await page.evaluate(side=>{
  const e=document.activeElement,canvas=window.__ENGINE__?.canvas;
  return {tag:e?.tagName??null,id:e?.id??null,isCanvas:!!e&&e===canvas,editable:!!e&&(e.isContentEditable===true||e.tagName==='TEXTAREA'&&!e.readOnly&&!e.disabled||e.tagName==='INPUT'&&['text','search','email','url','tel','password'].includes(e.type)&&!e.readOnly&&!e.disabled)};
 },side);
 await page.evaluate(()=>{
  globalThis.__labHostIme=[];
  for(const type of ['compositionstart','compositionupdate','compositionend','beforeinput','input'])document.addEventListener(type,e=>globalThis.__labHostIme.push({event:[e.type,e.data??null,e.inputType??null,e.isComposing??null],trusted:e.isTrusted,targetTag:e.target?.tagName??null}),true);
 });
 const steps=[];
 for(const cmd of imePlan(t)){
  let error=null;
  try{await page.send(cmd.method,cmd.params);}catch(e){error=String(e);}
  await page.waitForTimeout(150);
  let value=null,guestError=null;
  try{value=JSON.parse(await evalGuest('JSON.stringify(globalThis.__labInputRead())'));}catch(e){guestError=String(e);}
  steps.push({cmd,error,value,guestError});
  if(error)break;
 }
 const trace=await page.evaluate(()=>globalThis.__labHostIme);
 return {initial,focus,steps,trace,final:steps.at(-1)?.value??null};
}
// Chromium CDP Input.insertText commits an ongoing composition. The final
// native compositionend may have isTrusted=false even when the preceding
// composition/update/input events are trusted. Keep the raw flag and permit
// ONLY this last event, with matching commit text and trusted prior events.
export function validImeTrace(t,trace){
 if(!Array.isArray(trace)||!trace.length||!trace.some(e=>e.trusted===true))return false;
 return trace.every((e,i)=>e.trusted===true||(t.mode==='composition'&&i===trace.length-1&&e.trusted===false&&e.event?.[0]==='compositionend'&&e.event?.[1]===t.text));
}
function nativeEvents(t,r){
 const v=r.final,events=v?.[2],steps=r.steps??[],plan=imePlan(t);
 if(!r.focus?.editable||r.focus.id!=='field'||!same(steps.map(s=>s.cmd),plan)||steps.some(s=>s.error||s.guestError)||v?.[0]!=='field'||v?.[1]!==t.text||!Array.isArray(events)||!validImeTrace(t,r.trace)||!r.trace.every(e=>e.targetTag==='INPUT')||!same(r.trace.map(e=>e.event),events))return false;
 if(t.mode==='insert')return events.some(e=>e[0]==='beforeinput'&&e[1]===t.text&&e[2]==='insertText')&&events.some(e=>e[0]==='input'&&e[1]===t.text)&&!events.some(e=>e[0].startsWith('composition'));
 const comp=events.filter(e=>e[0].startsWith('composition'));
 const a=comp.findIndex(e=>e[0]==='compositionupdate'&&e[1]==='に'),b=comp.findIndex(e=>e[0]==='compositionupdate'&&e[1]==='日本');
 return steps[0]?.value?.[1]==='に'&&steps[1]?.value?.[1]==='日本'&&comp[0]?.[0]==='compositionstart'&&a>0&&b>a&&comp.at(-1)?.[0]==='compositionend'&&comp.at(-1)?.[1]===t.text&&events.some(e=>e[0]==='input');
}
export function imeVerdict(t,actual,reference){
 const click=inputVerdict(actual.initial,reference.initial,['field','',[]],t.actions);
 const referenceValid=click.referenceValid&&nativeEvents(t,reference);
 if(!referenceValid||!click.transportValid)return {status:'blocked',blockKind:'infrastructure',referenceValid,reason:'native IME or trusted focus setup invalid'};
 if(!click.actualValid)return {status:'failed',referenceValid,reason:'guest editable focus not established'};
 const plan=imePlan(t),steps=actual.steps??[];
 const commandsMatch=steps.length>0&&same(steps.map(s=>s.cmd),plan.slice(0,steps.length));
 if(!commandsMatch)return {status:'blocked',blockKind:'infrastructure',referenceValid,reason:'composition command evidence missing'};
 const errors=steps.filter(s=>s.error).map(s=>s.error);
 const explicitEditableError=errors.length===1&&/unable to set composition|no focused editable|no focused element|not editable|no text input/i.test(errors[0]);
 const noBridge=actual.focus?.isCanvas===true&&actual.focus.editable===false&&actual.trace?.length===0&&same(actual.final,['field','',[]])&&steps.every(s=>!s.guestError)&&((steps.length===plan.length&&!errors.length)||explicitEditableError);
 if(noBridge)return {status:'blocked',blockKind:'capability',referenceValid,reason:'focused host canvas exposes no editable IME/text bridge; guest composition semantics not reached'};
 if(errors.length||steps.length!==plan.length||steps.some(s=>s.guestError)||!validImeTrace(t,actual.trace))return {status:'blocked',blockKind:'infrastructure',referenceValid,reason:'IME delivery not demonstrated'};
 const guest=actual.focus?.editable===true&&same(actual.final,reference.final)&&same(actual.steps.map(s=>s.value),reference.steps.map(s=>s.value));
 return {status:guest?'passed':'failed',referenceValid,reason:guest?undefined:'delivered IME did not produce native guest semantics'};
}
