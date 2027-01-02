// Shared logical caret geometry for single-line text controls. The same
// platform text backend measures both the painter and pointer placement.
import type { Element } from '../dom/nodes';
import type { Box } from '../layout/box';
import type { ComputedStyle } from '../css/cascade';
import { measureText, type FontStyle, type TextBackend } from './metrics';

const textTypes=new Set(['text','search','url','tel','email','password','number']);
export function singleLineTextControl(el:Element|null): boolean {
  return !!el&&el.tagName==='input'&&textTypes.has(el.type.toLowerCase());
}
export function caretUsable(el:Element|null): el is Element {
  return !!el&&singleLineTextControl(el)&&!el.disabled&&!el.readOnly;
}
export function passwordControl(el:Element):boolean {return el.tagName==='input'&&el.type.toLowerCase()==='password';}
export function collapsedCaret(el:Element):boolean {
  const a=(el as any)._selectionStart,b=(el as any)._selectionEnd;
  return !Number.isFinite(a)||!Number.isFinite(b)||a===b;
}
let graphemeSegmenter:any;
export function caretBoundaries(value:string):number[] {
  const Segmenter=typeof Intl==='undefined'?undefined:(Intl as any).Segmenter;
  if(Segmenter){
    graphemeSegmenter??=new Segmenter(undefined,{granularity:'grapheme'});
    const result=Array.from(graphemeSegmenter.segment(value),(g:any)=>g.index as number);
    result.push(value.length);return result;
  }
  // Native QuickJS may not provide Intl.Segmenter; keep surrogate pairs,
  // combining marks, variation selectors and ZWJ chains together.
  const result=[0];let pos=0,join=false;
  for(const ch of value){
    const cp=ch.codePointAt(0)!;
    const continuation=join||cp===0x200d||/\p{Mark}/u.test(ch)||(cp>=0xfe00&&cp<=0xfe0f)||(cp>=0x1f3fb&&cp<=0x1f3ff);
    if(pos&&!continuation)result.push(pos);
    pos+=ch.length;join=cp===0x200d;
  }
  if(pos)result.push(pos);
  return result;
}
export function boundaryFloor(boundaries:number[],index:number):number{
  let lo=0,hi=boundaries.length-1;
  while(lo<hi){const mid=(lo+hi+1)>>1;if(boundaries[mid]<=index)lo=mid;else hi=mid-1;}
  return boundaries[lo]??0;
}
export function controlSelection(el:Element,value=String(el.value??'')):{start:number,end:number}|null{
  const a=(el as any)._selectionStart,b=(el as any)._selectionEnd;
  if(!Number.isFinite(a)||!Number.isFinite(b)||a===b)return null;
  const bounds=caretBoundaries(value);
  const start=boundaryFloor(bounds,Math.max(0,Math.min(value.length,Math.min(a,b))));
  const rawEnd=Math.max(0,Math.min(value.length,Math.max(a,b)));
  const floor=boundaryFloor(bounds,rawEnd);
  const end=floor===rawEnd?floor:stepCaret(value,floor,1);
  return end>start?{start,end}:null;
}
export function caretIndex(el:Element,value=String(el.value??'')):number {
  const raw=(el as any)._caret;
  const index=Number.isFinite(raw)?Math.max(0,Math.min(value.length,Math.trunc(raw))):value.length;
  return boundaryFloor(caretBoundaries(value),index);
}
export function stepCaret(value:string,index:number,delta:number):number {
  const boundaries=caretBoundaries(value);
  if(delta<0){for(let i=boundaries.length-1;i>=0;i--)if(boundaries[i]<index)return boundaries[i];return 0;}
  for(const n of boundaries)if(n>index)return n;return value.length;
}
export function controlFontStyle(cs:ComputedStyle):FontStyle{
  return {family:cs.fontFamilyList.join(', '),size:cs.fontSizePx,weight:cs.fontWeight,style:cs.fontStyle,
    fontStretch:cs.get('font-stretch'),fontKerning:cs.get('font-kerning'),fontVariantCaps:cs.get('font-variant-caps'),
    textRendering:cs.get('text-rendering'),letterSpacing:cs.letterSpacingPx,
    fontVariantNumeric:cs.get('font-variant-numeric')};
}
export function controlAdvance(text:string,cs:ComputedStyle,backend?:TextBackend):number{
  return measureText(text,controlFontStyle(cs),false,backend);
}
export function singleLineCaretGeometry(box:Box, value:string, backend?:TextBackend, textStyle=box.style,placeholderMode=false){
  const el=box.element,cs=box.style,rtl=cs.get('direction')==='rtl';
  const left=box.contentX,right=left+Math.max(0,box.contentW),width=right-left;
  const boundaries=caretBoundaries(value),masked=passwordControl(el)&&!placeholderMode;
  // The painter and all advance measurements receive only bullets for a
  // password value. Logical UTF-16 offsets remain on the actual DOM value.
  const display=masked?'•'.repeat(Math.max(0,boundaries.length-1)):value;
  const measure=(s:string)=>controlAdvance(s,textStyle,backend);
  const prefixAt=(index:number)=>{
    if(!masked)return measure(value.slice(0,index));
    let lo=0,hi=boundaries.length-1;
    while(lo<hi){const mid=(lo+hi+1)>>1;if(boundaries[mid]<=index)lo=mid;else hi=mid-1;}
    return measure(display.slice(0,lo));
  };
  const advance=measure(display);
  const pos=caretIndex(el,value),prefix=prefixAt(pos);
  const logical=rtl?advance-prefix:prefix;
  const align=cs.textAlign;
  const rightAligned=align==='right'||(align==='end'&&!rtl)||((align==='start'||!align)&&rtl);
  const gap=Math.max(0,width-advance);
  const aligned=align==='center'?gap/2:rightAligned?gap:0;
  // Reserve one CSS pixel at the end so a caret remains inside the clip.
  const maxScroll=Math.max(0,advance-width+1);
  let scroll=el._state.focus&&!placeholderMode?Math.max(0,Math.min(maxScroll,Number((el as any)._caretScrollX) || 0)):(rtl?maxScroll:0);
  if(el._state.focus&&!placeholderMode){
    if(logical<scroll)scroll=logical;
    if(logical-scroll>Math.max(0,width-1))scroll=logical-Math.max(0,width-1);
    scroll=Math.max(0,Math.min(maxScroll,scroll));
  }
  const textX=left+aligned-scroll;
  const caretX=Math.max(left,Math.min(Math.max(left,right-1),textX+logical));
  const xAt=(index:number)=>textX+(rtl?advance-prefixAt(index):prefixAt(index));
  return {textX,caretX,left,right,scroll,advance,rtl,display,advanceAt:prefixAt,xAt};
}
export function caretAtPoint(box:Box,value:string,x:number,backend?:TextBackend):number{
  const g=singleLineCaretGeometry(box,value,backend);
  const desired=g.rtl?g.advance-(x-g.textX):x-g.textX;
  const boundaries=caretBoundaries(value);
  let lo=0,hi=boundaries.length-1;
  while(lo<hi){const mid=(lo+hi)>>1;
    const a=g.advanceAt(boundaries[mid]),b=g.advanceAt(boundaries[mid+1]);
    if(desired>(a+b)/2)lo=mid+1;else hi=mid;
  }
  return boundaries[lo]??0;
}

/** Word selection uses grapheme boundaries even without Intl.Segmenter. The
 * fallback groups Unicode letters/numbers/marks/underscore; punctuation and
 * whitespace are distinct. It never divides a surrogate/combining sequence. */
export function controlWordRange(value:string,index:number):{start:number,end:number}{
  const boundaries=caretBoundaries(value);
  if(!value.length)return {start:0,end:0};
  let at=boundaryFloor(boundaries,Math.max(0,Math.min(value.length,index)));
  let slot=Math.max(0,boundaries.indexOf(at));if(slot===boundaries.length-1)slot--;
  const classify=(i:number)=>{const g=value.slice(boundaries[i],boundaries[i+1]);return /[\p{L}\p{N}\p{M}_]/u.test(g)?'word':/^\s+$/u.test(g)?'space':'punct';};
  if(slot>0&&classify(slot)==='space'&&classify(slot-1)==='word')slot--;
  const kind=classify(slot);let lo=slot,hi=slot+1;
  if(kind!=='punct'){while(lo>0&&classify(lo-1)===kind)lo--;while(hi<boundaries.length-1&&classify(hi)===kind)hi++;}
  return {start:boundaries[lo],end:boundaries[hi]};
}
