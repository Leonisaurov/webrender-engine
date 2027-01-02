import { strict as assert } from 'node:assert';
import { InputController } from '../src/engine/events/input';
const canvas={style:{},addEventListener(){},removeEventListener(){}} as unknown as HTMLCanvasElement;
const ordinary=new InputController(canvas,{});assert.equal(ordinary.nativeMouseSelection,false);ordinary.detach();
import { controlWordRange, caretBoundaries } from '../src/engine/text/control-caret';
const cases:[string,number,string][]=[
  ['alpha beta gamma',8,'beta'],
  ['alpha beta gamma',10,'beta'],
  ['A e\u0301 B',2,'e\u0301'],
  ['你好 world',1,'你好'],
  ['A 👩‍💻 B',3,'👩‍💻'],
  ['abc.def',3,'.'],
  ['',0,''],
];
for(const [v,p,want] of cases){const {start,end}=controlWordRange(v,p);assert.equal(v.slice(start,end),want);assert(caretBoundaries(v).includes(start));assert(caretBoundaries(v).includes(end));}
console.log('NATIVE_WORD_RANGE_GRAPHEME_OK',cases.length);
