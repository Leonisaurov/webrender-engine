/**
 * Optional, deliberately conservative source-to-source emitter.
 * It does not replace the exact emitters or their runtimes. Every direct
 * conversion must prove its operands/variables stay within the common domain.
 * Unknown semantics fail the ENTIRE conversion, never emit partial code.
 */
import { Parser, type Expr, type Stat } from "./parser.ts";
import { parseJs, type JExpr, type JStat, type JFn } from "./jsParser.ts";
import { tokenize, fromBytes, toBytes, type SourceComment } from "./lexer.ts";
import { tokenizeJs } from "./jsLexer.ts";
import {translateGameLua} from "./readableGame.ts";
import {isGameReadableSource,reverseGameJavascript} from "./readableGameReverse.ts";
import {gameHelperStart} from "./readableGameHelpers.ts";

export type ReadableLanguage = "lua" | "javascript";
export type ReadableResult =
  | { ok: true; code: string; strategy: "readable"; diagnostics: []; helpers?:string[] }
  | { ok: false; code: null; strategy: "readable"; diagnostics: { code: string; line: number; message: string }[] };

export type ReadableOptions = { profile?: "portable" | "aurora"; localizedHelpers?:boolean };
type HostKind="document"|"element"|"canvas"|"context"|"tokens"|"style";
type Host={k:"host";kind:HostKind;nullable:boolean};
type Int = { k: "int"; lo: number; hi: number };
type Float={k:"float"; value:number};
type Fact = Int | Float | {k:"i64"} | { k: "bool" } | { k: "str"; ascii: boolean }
  | { k: "array"; items: Fact[] } | { k: "record"; fields: Map<string, Fact> }
  | { k: "fn"; result: Fact; params?:Fact[] } | Host | {k:"null"} | {k:"maybe-str"} | {k:"void"} | {k:"callback"};
type Val = { code: string; fact: Fact; shift?:{base:string;delta:number} };
type Binding = { fact: Fact; constant: boolean; stable?:Int; wide?:boolean };
const INT = (n: number): Int => range(n, n);
const BOOL: Fact = { k: "bool" };
const STR: Fact={k:"str",ascii:false}, NULL:Fact={k:"null"}, VOID:Fact={k:"void"}, I64:Fact={k:"i64"};
const host=(kind:HostKind,nullable=false):Host=>({k:"host",kind,nullable});
const jsReserved = new Set(("await break case catch class const continue debugger default delete do else enum export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield eval arguments").split(" "));
const luaReserved = new Set(("and break do else elseif end false for function goto if in local nil not or repeat return then true until while _ENV").split(" "));
const reserved = new Set([...jsReserved, ...luaReserved, "print", "console", "Math", "io", "tostring", "undefined", "NaN", "Infinity"]);
const auroraReserved=new Set(["document","Object","String","BigInt","Number","table","pairs","ipairs"]);
const protoKeys = new Set(["__proto__", "prototype", "constructor", "__index", "__newindex", "__len", "__metatable"]);
const ident = /^[A-Za-z_][A-Za-z0-9_]*$/;
class Refusal extends Error {
  code: string;
  line: number;
  constructor(code: string, line: number, message: string) {
    super(message); this.code = code; this.line = line;
  }
}
function refuse(code: string, message: string, line = 1): never {
  throw new Refusal(code, line, message);
}
function range(lo: number, hi: number): Int {
  if (!Number.isSafeInteger(lo) || !Number.isSafeInteger(hi) || lo > hi)
    refuse("integer-precision", "Integer range is not provably exact in both runtimes.");
  return { k: "int", lo, hi };
}
function asInt(f: Fact): Int {
  if (f.k !== "int") refuse("numeric-coercion", "Only proven safe integers can use direct numeric operators.");
  return f;
}
function asBool(f: Fact): void {
  if (f.k !== "bool") refuse("truthiness", "Conditions and logical operators require actual booleans; Lua and JavaScript truthiness differ.");
}
function keyName(name: string): string {
  if (protoKeys.has(name)) refuse("prototype-metatable", "Prototype and metatable-related properties are not directly portable.");
  return name;
}
function luaString(text: string): string {
  // JSON escapes for controls like NUL are not Lua escapes. Use Lua hexadecimal.
  return '"' + text.replace(/[\x00-\x1f\x7f"\\]/g, c => c === '"' || c === "\\" ? "\\" + c :
    c === "\n" ? "\\n" : c === "\r" ? "\\r" : c === "\t" ? "\\t" :
      "\\x" + c.charCodeAt(0).toString(16).padStart(2, "0")) + '"';
}
function validString(s: string): Fact {
  if (new TextDecoder().decode(new TextEncoder().encode(s)) !== s) refuse("string-encoding", "Unpaired surrogate or binary string is not portable as Unicode text.");
  return { k: "str", ascii: /^[\x00-\x7f]*$/.test(s) };
}
function merge(a: Fact, b: Fact, structural=false): Fact {
  if (a.k === "int" && b.k === "int") return range(Math.min(a.lo, b.lo), Math.max(a.hi, b.hi));
  if (a.k === "str" && b.k === "str") return { k: "str", ascii: a.ascii && b.ascii };
  if (a.k === "bool" && b.k === "bool") return BOOL;
  if(a.k==="i64"&&b.k==="i64")return I64;
  if(structural&&a.k==="array"&&b.k==="array"&&a.items.length===b.items.length)return {k:"array",items:a.items.map((f,i)=>merge(f,b.items[i],true))};
  if(structural&&a.k==="record"&&b.k==="record"&&a.fields.size===b.fields.size&&[...a.fields.keys()].every(k=>b.fields.has(k)))return {k:"record",fields:new Map([...a.fields].map(([k,f])=>[k,merge(f,b.fields.get(k)!,true)]))};
  if (a === b) return a;
  refuse("branch-types", "Branches assign incompatible or unproven values to a binding.");
}
function arithmetic(op: string, a: Fact, b: Fact): Int {
  const x = asInt(a), y = asInt(b);
  if (op === "+") return range(x.lo + y.lo, x.hi + y.hi);
  if (op === "-") return range(x.lo - y.hi, x.hi - y.lo);
  if (op === "*") {
    if ((x.lo <= 0 && x.hi >= 0 && y.lo < 0) || (y.lo <= 0 && y.hi >= 0 && x.lo < 0))
      refuse("negative-zero", "Multiplication might produce JavaScript negative zero.");
    const vals = [x.lo*y.lo,x.lo*y.hi,x.hi*y.lo,x.hi*y.hi];
    return range(Math.min(...vals),Math.max(...vals));
  }
  if (op === "%") {
    if (x.lo < 0 || y.lo <= 0) refuse("remainder", "Negative operands and zero divisors have different remainder semantics.");
    return range(0, Math.min(x.hi, y.hi-1));
  }
  refuse("numeric-operation", "Division, exponentiation, and bitwise operations need the fidelity runtime.");
}
function comparison(op: string, a: Fact, b: Fact): Fact {
  const primitives = ["int", "str", "bool"];
  if (!primitives.includes(a.k) || !primitives.includes(b.k))
    refuse("identity", "Object/table identity, nil and cross-runtime coercions require fidelity.");
  if (["==", "~=", "===", "!=="].includes(op)) return BOOL;
  if (a.k === "int" && b.k === "int") return BOOL;
  if (a.k === "str" && b.k === "str" && a.ascii && b.ascii) return BOOL;
  refuse("comparison", "Ordered comparisons require integers or ASCII strings; byte and Unicode ordering differ.");
}

class Emitter {
  target: ReadableLanguage;
  comments: SourceComment[];
  private positions?: WeakMap<Stat, number>;
  private commentIndex = 0;
  private lines: string[] = [];
  private scopes: Map<string, Binding>[] = [new Map()];
  // In a function body, immutable captured locals are permitted; mutable
  // captures cannot be assigned a reliable range at unknown call times.
  private captureDepth: number | null = null;
  private line = 1;
  private loopDepth = 0;
  private functionReturns: Fact | null = null;
  private returnAllowed = false;
  private aurora:boolean;
  private inferenceBudget=1200;
  private writes=new Map<string,unknown[]>();
  private capturedWrites=new Set<string>();
  constructor(target: ReadableLanguage, comments: SourceComment[], positions?: WeakMap<Stat, number>, options:ReadableOptions={}) {
    this.target = target; this.comments = comments; this.positions = positions; this.aurora=options.profile==="aurora";
  }
  private get js() { return this.target === "javascript"; }
  private put(line: string) { this.lines.push("  ".repeat(this.scopes.length - 1) + line); }
  private commentThrough(line: number) {
    while (this.commentIndex < this.comments.length && this.comments[this.commentIndex].line <= line) {
      const c = this.comments[this.commentIndex++];
      for (const row of c.text.split(/\r\n|[\n\r\u2028\u2029]/)) this.put((this.js ? "//" : "--") + (row.startsWith(" ") || row === "" ? row : " " + row));
    }
  }
  private at(line?: number) { if (line !== undefined) this.line = line; this.commentThrough(this.line); }
  private error(code: string, msg: string): never { return refuse(code,msg,this.line); }
  private push() { this.scopes.push(new Map()); }
  private pop() { this.scopes.pop(); }
  private block(body: () => void) { this.push(); body(); this.pop(); }
  private lookup(name: string): Binding {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const binding = this.scopes[i].get(name);
      if (binding) {
        if (this.captureDepth !== null && i < this.captureDepth && !binding.constant&&!binding.stable&&!binding.wide)
          this.error("mutable-closure", "A mutable closure capture needs fidelity mode.");
        return binding;
      }
    }
    return this.error("unknown-global", `Unknown or host-specific name "${name}"; use fidelity mode for APIs.`);
  }
  private name(name: string) {
    if (!ident.test(name) || reserved.has(name) || this.aurora && auroraReserved.has(name)) this.error("binding-name", `Binding "${name}" would shadow a helper or is not valid in both languages.`);
    if (this.scopes.some(scope => scope.has(name))) this.error("shadowing", `Shadowing/redeclaration of "${name}" needs the fidelity scope model.`);
  }
  private bind(name: string, fact: Fact, constant: boolean) {
    this.name(name);
    this.scopes.at(-1)!.set(name, { fact, constant:constant||this.aurora&&!this.writes.has(name) });
  }
  private writable(name: string): Binding {
    const b = this.lookup(name);
    if (b.constant || b.fact.k === "fn") this.error("constant-write", `Cannot directly reassign "${name}".`);
    if (this.loopDepth && !this.scopes.at(-1)!.has(name)&&!b.stable&&!b.wide)
      this.error("loop-state", "Mutation of outer state in a loop needs range analysis beyond this direct mode.");
    return b;
  }
  private val(code: string, fact: Fact): Val { return { code, fact }; }
  private str(text: string): Val { return this.val(this.js ? JSON.stringify(text) : luaString(text), validString(text)); }
  private scalar(v: Val) {
    if (["void","callback","null"].includes(v.fact.k)) this.error("host-value","Void, callback or standalone nil/null values require fidelity.");
    if (v.fact.k === "fn") this.error("escaping-function", "Function values may only be called directly in readable mode.");
    return v;
  }
  private unary(op: string, v: Val): Val {
    if(this.aurora&&v.fact.k==="host"&&(this.js?op==="not":op==="!"))return this.val(`(${v.code} ${this.js?"=== null":"== nil"})`,BOOL);
    if (op === "not" || op === "!") {
      asBool(v.fact);
      return this.val(this.js ? `(!${v.code})` : `(not ${v.code})`, BOOL);
    }
    if (op === "-" ) {
      if(this.aurora&&this.js&&v.fact.k==="i64")return this.val(`BigInt.asIntN(64, -(${v.code}))`,I64);
      if(this.aurora&&v.fact.k==="float")return this.val(`(-${v.code})`,{k:"float",value:-v.fact.value});
      const n = asInt(v.fact);
      if (n.lo <= 0 && n.hi >= 0) this.error("negative-zero", "JavaScript negative zero is not a Lua integer.");
      return this.val(`(-${v.code})`,range(-n.hi,-n.lo));
    }
    if (op === "#" && v.fact.k === "array") return this.val(`(${v.code}).length`,INT(v.fact.items.length));
    return this.error("unary", "Unary operator is not in the proven common domain.");
  }
  private bigCode(v:Val):string{
    if(v.fact.k==="i64")return v.code;
    if(v.fact.k!=="int")this.error("wide-integer","Cannot coerce noninteger to signed Lua integer.");
    return /^-?\d+$/.test(v.code)?v.code+"n":`BigInt(${v.code})`;
  }
  private pureLength(code:string):boolean{return /^-?\d+$/.test(code)||/^\(?[A-Za-z_][A-Za-z0-9_]*\)?\.length$/.test(code);}
  private binary(op: string, a: Val, b: Val): Val {
    if(this.aurora&&this.js&&(a.fact.k==="i64"||b.fact.k==="i64")){
      if(op===".."&&["str","int","i64"].includes(a.fact.k)&&["str","int","i64"].includes(b.fact.k)){
        const aa=a.fact.k==="str"?a.code:`String(${a.code})`,bb=b.fact.k==="str"?b.code:`String(${b.code})`;
        return this.val(`(${aa} + ${bb})`,STR);
      }
      if(!["int","i64"].includes(a.fact.k)||!["int","i64"].includes(b.fact.k))this.error("wide-integer","Wide Lua integers require a proven integer counterpart.");
      const left=this.bigCode(a),right=this.bigCode(b);
      if(["+","-","*"].includes(op))return this.val(`BigInt.asIntN(64, ${left} ${op} ${right})`,I64);
      if(op==="%"&&b.fact.k==="int"&&b.fact.lo===b.fact.hi&&b.fact.lo>0&&this.pureLength(b.code)){
        return this.val(`Number(((${left} % ${right}) + ${right}) % ${right})`,range(0,b.fact.hi-1));
      }
      if(["==","~=","<","<=",">",">="].includes(op))return this.val(`(${left} ${op==="=="?"===":op==="~="?"!==":op} ${right})`,BOOL);
      return this.error("wide-integer","Only signed 64-bit wrap arithmetic, integer comparison, and positive exact modulo are direct.");
    }
    if(this.aurora&&!this.js&&(a.fact.k==="i64"||b.fact.k==="i64")){
      if(op==="+"&&[a.fact.k,b.fact.k].includes("str"))this.error("wide-integer","JavaScript BigInt/strings require explicit String conversion.");
      if(a.fact.k==="i64"&&b.fact.k==="i64"&&["===","!==","<","<=",">",">="].includes(op))
        return this.val(`(${a.code} ${op==="==="?"==":op==="!=="?"~=":op} ${b.code})`,BOOL);
      return this.error("wide-integer","Unbounded JavaScript BigInt arithmetic requires explicit signed 64-bit normalization.");
    }
    if(this.aurora&&(a.fact.k==="float"||b.fact.k==="float")&&["+","-","*","/"].includes(op)){
      const val=(f:Fact)=>f.k==="float"?f.value:f.k==="int"&&f.lo===f.hi?f.lo:NaN;
      const x=val(a.fact),y=val(b.fact),n=op==="+"?x+y:op==="-"?x-y:op==="*"?x*y:x/y;
      if(!Number.isFinite(n))this.error("float-range","Only finite exact constant float expressions are direct.");
      return this.val(`(${a.code} ${op} ${b.code})`,{k:"float",value:n});
    }
    if(this.aurora && ((this.js&&op===".."&&["str","int"].includes(a.fact.k)&&["str","int"].includes(b.fact.k))||(!this.js&&op==="+"&&[a.fact.k,b.fact.k].includes("str")&&["str","int"].includes(a.fact.k)&&["str","int"].includes(b.fact.k)))){
      const left=this.js&&a.fact.k==="int"&&b.fact.k==="int"?`String(${a.code})`:a.code;
      return this.val(`(${left} ${this.js?"+":".."} ${b.code})`,{k:"str",ascii:(a.fact.k==="int"||a.fact.k==="str"&&a.fact.ascii)&&(b.fact.k==="int"||b.fact.k==="str"&&b.fact.ascii)});
    }
    if(this.aurora&&((a.fact.k==="null"&&["host","maybe-str"].includes(b.fact.k))||(b.fact.k==="null"&&["host","maybe-str"].includes(a.fact.k)))){
      if(!(this.js?["==","~="]:["===","!=="]).includes(op))this.error("nullable-comparison","Use explicit Lua nil or JavaScript strict null equality.");
      return this.val(`(${a.code} ${this.js?(op==="=="?"===":"!=="):(op==="==="?"==":"~=")} ${b.code})`,BOOL);
    }
    if (op === "and" || op === "or" || op === "&&" || op === "||") {
      asBool(a.fact); asBool(b.fact);
      const and = op === "and" || op === "&&";
      return this.val(`(${a.code} ${this.js ? and ? "&&" : "||" : and ? "and" : "or"} ${b.code})`,BOOL);
    }
    if ((op === ".." || op === "+") && a.fact.k === "str" && b.fact.k === "str") {
      return this.val(`(${a.code} ${this.js ? "+" : ".."} ${b.code})`,{ k:"str", ascii:a.fact.ascii && b.fact.ascii });
    }
    if (["+", "-", "*", "%"].includes(op)) {
      const v=this.val(`(${a.code} ${op} ${b.code})`,arithmetic(op,a.fact,b.fact));
      if(this.aurora&&(op==="+"||op==="-")&&b.fact.k==="int"&&b.fact.lo===b.fact.hi&&/^-?\d+$/.test(b.code)){
        const delta=(a.shift?.delta??0)+(op==="+"?b.fact.lo:-b.fact.lo);
        if(Number.isSafeInteger(delta))v.shift={base:a.shift?.base??a.code,delta};
      }
      return v;
    }
    if (["==", "~=", "===", "!==", "<", "<=", ">", ">="].includes(op)) {
      if (!this.js && (op === "==" || op === "~=")) this.error("loose-equality","JavaScript loose equality needs fidelity.");
      const mapped = this.js ? op === "==" ? "===" : op === "~=" ? "!==" : op : op === "===" ? "==" : op === "!==" ? "~=" : op;
      return this.val(`(${a.code} ${mapped} ${b.code})`,comparison(op,a.fact,b.fact));
    }
    return this.error("operator", `Operator "${op}" requires fidelity mode.`);
  }
  private collection(items: Val[], fields?: [string, Val][]): Val {
    if(this.aurora&&[...items,...(fields??[]).map(x=>x[1])].some(v=>["host","maybe-str","null","void","callback"].includes(v.fact.k)))this.error("host-collection","Host values and potentially missing values in collections require fidelity.");
    if (fields) {
      const map = new Map<string,Fact>();
      const code = fields.map(([k, v]) => {
        keyName(k); if (map.has(k)) this.error("duplicate-key","Duplicate object/table key.");
        map.set(k,this.scalar(v).fact);
        const quoted = this.str(k).code;
        return ident.test(k)&&!jsReserved.has(k)&&!luaReserved.has(k) ? `${k}${this.js?": ":" = "}${v.code}` : this.js ? `[${quoted}]: ${v.code}` : `[${quoted}] = ${v.code}`;
      });
      return this.val(`{ ${code.join(", ")} }`,{k:"record", fields:map});
    }
    return this.val(this.js ? `[${items.map(v=>this.scalar(v).code).join(", ")}]` : `{ ${items.map(v=>this.scalar(v).code).join(", ")} }`,{k:"array",items:items.map(v=>v.fact)});
  }
  private access(obj: Val, prop: Val, key?: string): Val {
    if(obj.fact.k==="host"){if(key===undefined)this.error("host-property","Dynamic host property access requires fidelity.");return this.hostProperty(obj,key,false);}
    if (obj.fact.k === "array") {
      if (!this.js && key === "length") return this.val(`#(${obj.code})`,INT(obj.fact.items.length));
      const i = asInt(prop.fact), offset = this.js ? 1 : 0;
      if (i.lo < offset || i.hi-offset >= obj.fact.items.length) this.error("index-bounds","Array index is not proved in range.");
      const facts = obj.fact.items.slice(i.lo-offset,i.hi-offset+1);
      let fact = facts[0]; for (const f of facts.slice(1)) fact = merge(fact,f,this.aurora);
      // A proven exact value does not imply a pure expression: e.g. f()
      // may print before returning a constant. Fold only an actual literal.
      const sub = prop.shift?.delta===(this.js?1:-1)?prop.shift.base:i.lo === i.hi && /^-?\d+$/.test(prop.code) ? String(i.lo + (this.js ? -1 : 1)) : `(${prop.code} ${this.js ? "-" : "+"} 1)`;
      // Parenthesize literal collections before indexing in both languages.
      return this.val(`${ident.test(obj.code)?obj.code:`(${obj.code})`}[${sub}]`,fact);
    }
    if (obj.fact.k === "record" && key !== undefined) {
      const fact = obj.fact.fields.get(keyName(key));
      if (!fact) this.error("missing-key","Unknown record key; missing properties differ between runtimes.");
      const base=ident.test(obj.code)?obj.code:`(${obj.code})`;
      return this.val(ident.test(key)&&!jsReserved.has(key)&&!luaReserved.has(key)?`${base}.${key}`:`${base}[${this.str(key).code}]`,fact);
    }
    return this.error("table-index","Only dense arrays and statically known data-record fields are directly portable.");
  }

  private receiver(obj:Val){return /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(obj.code)||obj.code.endsWith(")")?obj.code:`(${obj.code})`;}
  private member(obj:Val,key:string){return `${this.receiver(obj)}.${key}`;}
  private hostProperty(obj:Val,key:string,write:boolean):Val{
    if(obj.fact.k!=="host")this.error("host-receiver","Host property requires a proven DOM/Canvas receiver.");
    const kind=obj.fact.kind;let fact:Fact|undefined;
    if(kind==="element"||kind==="canvas"){
      if(["textContent","id","className"].includes(key)||!write&&["tagName","localName"].includes(key))fact=STR;
      if(!write&&key==="classList")fact=host("tokens");
      if(!write&&key==="style")fact=host("style");
      if(kind==="canvas"&&(key==="width"||key==="height"))fact=range(0,0xffffffff);
    }
    if(kind==="context"){
      if(["fillStyle","strokeStyle","font","textAlign","textBaseline","direction","lineCap","lineJoin","globalCompositeOperation","imageSmoothingQuality","shadowColor"].includes(key))fact=STR;
      if(["lineWidth","miterLimit","lineDashOffset","globalAlpha","shadowBlur","shadowOffsetX","shadowOffsetY"].includes(key)&&write)fact=range(Number.MIN_SAFE_INTEGER,Number.MAX_SAFE_INTEGER);
      if(key==="imageSmoothingEnabled")fact=BOOL;
    }
    if(kind==="style"&&key==="cssText")fact=STR;
    if(!fact)this.error("host-property",`Property ${kind}.${key} is outside the proven readable Aurora profile.`);
    return this.val(this.member(obj,key),fact);
  }
  private hostWrite(obj:Val,key:string,value:Val){
    const target=this.hostProperty(obj,key,true);
    if(target.fact.k!==value.fact.k)this.error("host-value",`Property ${key} requires a ${target.fact.k} value; coercion is not guessed.`);
    this.put(`${!this.js&&target.code.startsWith("(")?";":""}${target.code} = ${value.code}${this.js?";":""}`);
  }
  private hostCall(obj:Val,key:string,args:Val[]):Val{
    if(obj.fact.k!=="host")return this.error("method-receiver",`Method ${key} does not have a proven Aurora receiver; arbitrary self/this binding requires fidelity.`);
    const kind=obj.fact.kind;
    const match=(types:string[])=>args.length===types.length&&args.every((a,i)=>a.fact.k===types[i]);
    const literal=(a:Val|undefined)=>a?.fact.k==="str"&&a.code.startsWith('"') ? (()=>{try{return JSON.parse(a.code)}catch{return null}})():null;
    const attribute=()=>{const k=literal(args[0]);return typeof k==="string"&&/^(?:id|class|title|data-[\w-]+|aria-[\w-]+)$/.test(k);};
    let result:Fact|undefined;
    if(kind==="document"){
      if((key==="getElementById"||key==="querySelector")&&match(["str"]))result=host("element",true);
      if(key==="createElement"&&match(["str"])&&/^(?:div|span|p|h[1-6]|button|section|article|ul|ol|li|canvas|label|strong|em)$/.test(literal(args[0])??""))result=host("element");
    }
    if(kind==="element"||kind==="canvas"){
      if(key==="setAttribute"&&attribute()&&match(["str","str"]))result=VOID;
      if(key==="getAttribute"&&attribute()&&match(["str"]))result={k:"maybe-str"};
      if(key==="hasAttribute"&&attribute()&&match(["str"]))result=BOOL;
      if(key==="removeAttribute"&&attribute()&&match(["str"]))result=VOID;
      if(key==="getContext"&&literal(args[0])==="2d"&&args.length===1){result=host("context",true);
        if(ident.test(obj.code)&&this.scopes.length===1&&this.captureDepth===null)this.scopes[0].get(obj.code)!.fact=host("canvas",obj.fact.nullable);
      }
      if(key==="addEventListener"&&args.length===2&&literal(args[0])==="click"&&args[1].fact.k==="callback")result=VOID;
      if(key==="appendChild"&&args.length===1&&args[0].fact.k==="host"&&args[0].fact.kind==="element"&&!args[0].fact.nullable)result=args[0].fact;
      if(key==="remove"&&!args.length)result=VOID;
    }
    if(kind==="tokens"){
      if((key==="add"||key==="remove")&&args.length>0&&args.every(a=>a.fact.k==="str"))result=VOID;
      if(key==="contains"&&match(["str"]))result=BOOL;
      if(key==="toggle"&&(match(["str"])||match(["str","bool"])))result=BOOL;
      if(key==="replace"&&match(["str","str"]))result=BOOL;
    }
    if(kind==="style"){
      if(key==="setProperty"&&(match(["str","str"])||match(["str","str","str"])))result=VOID;
      if((key==="getPropertyValue"||key==="removeProperty")&&match(["str"]))result=STR;
    }
    const canvas:Record<string,[number,number]>={fillRect:[4,4],clearRect:[4,4],strokeRect:[4,4],beginPath:[0,0],closePath:[0,0],moveTo:[2,2],lineTo:[2,2],rect:[4,4],arc:[5,6],ellipse:[7,8],arcTo:[5,5],quadraticCurveTo:[4,4],bezierCurveTo:[6,6],fill:[0,1],stroke:[0,0],clip:[0,1],fillText:[3,4],strokeText:[3,4],save:[0,0],restore:[0,0],translate:[2,2],scale:[2,2],rotate:[1,1],transform:[6,6],setTransform:[6,6],resetTransform:[0,0]};
    if(kind==="context"&&Object.hasOwn(canvas,key)){
      const [min,max]=canvas[key];
      if(args.length>=min&&args.length<=max&&args.every((a,i)=>{
        if(key==="fill"||key==="clip")return ["nonzero","evenodd"].includes(literal(a));
        if((key==="fillText"||key==="strokeText")&&i===0)return a.fact.k==="str";
        if(key==="arc"&&i===5||key==="ellipse"&&i===7)return a.fact.k==="bool";
        return a.fact.k==="int"||a.fact.k==="float";
      }))result=VOID;
    }
    if(!result)this.error("host-method",`Unsupported Aurora method or argument shape: ${kind}.${key}. Use fidelity for this operation.`);
    return this.val(`${this.receiver(obj)}${this.js?".":":"}${key}(${args.map(a=>a.code).join(", ")})`,result);
  }
  private callback(body:()=>void):Val{
    if(this.captureDepth!==null)this.error("callback-shape","Nested callbacks require fidelity.");
    const oldDepth=this.captureDepth,oldAllowed=this.returnAllowed,oldReturn=this.functionReturns,oldLoop=this.loopDepth;
    const depth=this.scopes.length-1,start=this.lines.length;
    this.captureDepth=this.scopes.length;this.returnAllowed=false;this.functionReturns=null;this.loopDepth=0;
    this.block(body);
    const lines=this.lines.splice(start);
    this.captureDepth=oldDepth;this.returnAllowed=oldAllowed;this.functionReturns=oldReturn;this.loopDepth=oldLoop;
    return this.val((this.js?"function() {":"function()")+"\n"+lines.join("\n")+"\n"+"  ".repeat(depth)+(this.js?"}":"end"),{k:"callback"});
  }
  private luaArg(e:Expr,allow:boolean):Val{
    if(allow&&e.k==="func"){
      if(e.params.length||e.vararg)this.error("callback-parameters","Use a zero-argument synchronous click callback in readable mode.");
      return this.callback(()=>e.body.forEach(x=>this.luaStat(x)));
    }
    return this.luaExpr(e);
  }
  private jsArg(e:JExpr,allow:boolean):Val{
    if(allow&&e.k==="fn"){
      if(e.params.length||e.async||e.generator||e.usaThis||e.usaArguments||e.name||e.method||!Array.isArray(e.body))this.error("callback-parameters","Use an anonymous zero-argument synchronous click callback with a block body.");
      const b=e.body;return this.callback(()=>b.forEach(x=>this.jsStat(x)));
    }
    return this.jsExpr(e);
  }

  private directCall(name: string, args: Val[]): Val {
    if(this.aurora&&!this.js&&name==="BigInt"){
      if(args.length!==1||!["int","i64"].includes(args[0].fact.k))this.error("wide-integer","BigInt requires a proven integer.");
      return this.val(args[0].code,I64);
    }
    if(this.aurora&&name===(this.js?"tostring":"String")){
      if(args.length!==1||!["int","i64","str","bool"].includes(args[0].fact.k))this.error("string-coercion","Only proven scalar values can be explicitly converted to text.");
      const v=args[0];return this.val(`${this.js?"String":"tostring"}(${v.code})`,{k:"str",ascii:v.fact.k==="str"?v.fact.ascii:true});
    }
    const f = this.lookup(name).fact;
    if(f.k!=="fn")this.error("unknown-call","Only locally proven functions can be called directly.");
    const params=f.params??[];
    if(args.length!==params.length||args.some((a,i)=>{
      const b=params[i];return a.fact.k!==b.k || a.fact.k==="int"&&b.k==="int"&&(a.fact.lo<b.lo||a.fact.hi>b.hi) || a.fact.k==="str"&&b.k==="str"&&b.ascii&&!a.fact.ascii;
    }))this.error("function-arguments",`Function ${name} requires its inferred fixed arity and argument types (${params.map(p=>p.k).join(", ")}).`);
    return this.val(`${name}(${args.map(a=>a.code).join(", ")})`,f.result);
  }
  private print(args: Val[]): string {
    // Native print has tab separators; console.log has spaces and formatter
    // semantics. Build exactly one argument for multiple values; no coercion of
    // unknown/user-defined objects. Single-argument output is natural.
    for (const v of args) if (!["int","i64","str","bool"].includes(v.fact.k)) this.error("print-value","Printing a non-scalar requires fidelity.");
    if (!args.length) return this.js ? 'console.log("");' : 'print("")';
    if (this.js) {
      if (args.length === 1) return `console.log(${args[0].fact.k==="i64"?`String(${args[0].code})`:args[0].code});`;
      return `console.log([${args.map(v=>v.code).join(", ")}].join("\\t"));`;
    }
    if(args.some(v=>v.fact.k==="i64"))this.error("console-bigint","Use explicit String/array join before logging BigInt values to preserve console formatting.");
    if (args.length === 1) return `print(${args[0].code})`;
    if (args[0].fact.k === "str") this.error("console-format","JavaScript console format strings can interpret later arguments; use fidelity.");
    return `print(${args.map(v=>`tostring(${v.code})`).join(' .. " " .. ')})`;
  }
  private luaExpr(e: Expr): Val {
    switch (e.k) {
      case "number":
        if(this.aurora&&typeof e.v==="number"&&Number.isFinite(e.v))return this.val(Object.is(e.v,-0)?"-0.0":String(e.v),{k:"float",value:e.v});
        if(this.aurora&&typeof e.v==="bigint"&&!Number.isSafeInteger(Number(e.v)))return this.val(String(e.v)+"n",I64);
        if (typeof e.v !== "bigint" || !Number.isSafeInteger(Number(e.v))) this.error("integer-precision","Lua floats and integers outside JS's safe range require fidelity.");
        return this.val(String(e.v),INT(Number(e.v)));
      case "string": {
        const s = fromBytes(e.v);
        if (toBytes(s) !== e.v) this.error("string-encoding","Non-UTF8 Lua byte string needs fidelity.");
        return this.str(s);
      }
      case "true": case "false": return this.val(e.k,BOOL);
      case "var": return this.val(e.name,this.aurora&&e.name==="document"?host("document"):this.lookup(e.name).fact);
      case "nil": if(this.aurora)return this.val("null",NULL);break;
      case "method": if(this.aurora)return this.hostCall(this.luaExpr(e.obj),e.name,e.args.map((v,i)=>this.luaArg(v,e.name==="addEventListener"&&i===1)));break;
      // Every accepted expression has one proven value, and the emitter itself
      // groups compound operators and wraps member receivers as needed. Keeping
      // source-only parentheses here makes generated code grow on each round.
      case "paren": return this.luaExpr(e.e);
      case "un": return this.unary(e.op,this.luaExpr(e.e));
      case "bin": return this.binary(e.op,this.luaExpr(e.l),this.luaExpr(e.r));
      case "and": case "or": return this.binary(e.k,this.luaExpr(e.l),this.luaExpr(e.r));
      case "table": {
        if (e.items.every(x=>x.key === null)) return this.collection(e.items.map(x=>this.luaExpr(x.value)));
        if (e.items.every(x=>x.key?.k === "string")) return this.collection([],e.items.map(x=>[fromBytes((x.key as Extract<Expr,{k:"string"}>).v),this.luaExpr(x.value)]));
        return this.error("table-shape","Mixed, sparse or dynamic-key Lua tables require fidelity.");
      }
      case "index": if(this.aurora&&e.obj.k==="var"&&e.obj.name==="math"&&e.key.k==="string"&&fromBytes(e.key.v)==="pi")return this.val("Math.PI",{k:"float",value:Math.PI});return this.access(this.luaExpr(e.obj),this.luaExpr(e.key),e.key.k === "string" ? fromBytes(e.key.v) : undefined);
      case "call":
        if (e.fn.k === "var") return this.directCall(e.fn.name,e.args.map(v=>this.luaExpr(v)));
        return this.error("unknown-call","Dynamic and host function calls require fidelity.");
      default: break;
    }
    return this.error("lua-expression",`Lua expression "${e.k}" needs fidelity (nil, varargs, multiple returns, methods and functions are not guessed).`);
  }
  private unparen(e:JExpr):JExpr{return e.k==="paren"?this.unparen(e.e):e;}
  private positiveModulo(e:JExpr):Val|undefined{
    const outer=this.unparen(e);
    if(outer.k!=="bin"||outer.op!=="%")return;
    const add=this.unparen(outer.l),d3=this.unparen(outer.r);
    if(add.k!=="bin"||add.op!=="+")return;
    const rem=this.unparen(add.l),d2=this.unparen(add.r);
    if(rem.k!=="bin"||rem.op!=="%")return;
    const d1=this.unparen(rem.r);
    const den=(x:JExpr):Val|undefined=>{
      if(x.k==="bigint"){let n:bigint;try{n=BigInt(x.v)}catch{return;} if(n<=0n||n>BigInt(Number.MAX_SAFE_INTEGER))return;return this.val(String(n),INT(Number(n)));}
      if(x.k!=="call"||x.optional||x.callee.k!=="name"||x.callee.name!=="BigInt"||x.args.length!==1||x.args[0].spread)return;
      const arg=this.unparen(x.args[0].e);
      const pure=arg.k==="num"||arg.k==="member"&&!arg.computed&&!arg.optional&&this.unparen(arg.obj).k==="name"&&arg.prop.k==="str"&&arg.prop.v==="length";
      if(!pure)return;
      const v=this.jsExpr(x.args[0].e);
      if(v.fact.k!=="int"||v.fact.lo!==v.fact.hi||v.fact.lo<=0)return;
      
      return v;
    };
    const x=den(d1),y=den(d2),z=den(d3);
    if(!x||!y||!z||x.code!==y.code||x.code!==z.code)return;
    const a=this.jsExpr(rem.l);
    if(a.fact.k!=="i64"||x.fact.k!=="int")return;
    return this.val(`(${a.code} % ${x.code})`,range(0,x.fact.hi-1));
  }
  private jsExpr(e: JExpr): Val {
    switch (e.k) {
      case "bigint": if(this.aurora){const n=BigInt(e.v);if(n<-(1n<<63n)||n>(1n<<63n)-1n)this.error("wide-integer","BigInt literal exceeds signed Lua integer range.");return this.val(String(n),I64);}break;
      case "num": if(this.aurora&&Number.isFinite(e.v)&&!Number.isInteger(e.v))return this.val(String(e.v),{k:"float",value:e.v});return this.val(String(e.v),INT(e.v));
      case "str": return this.str(e.v);
      case "bool": return this.val(String(e.v),BOOL);
      case "name": return this.val(e.name,this.aurora&&e.name==="document"?host("document"):this.lookup(e.name).fact);
      case "null": if(this.aurora)return this.val("nil",NULL);break;
      // Source grouping is encoded in the AST; target operator grouping is emitted.
      case "paren": return this.jsExpr(e.e);
      case "un": if(this.aurora&&e.op==="-"&&e.e.k==="bigint"){const n=-BigInt(e.e.v);if(n<-(1n<<63n)||n>(1n<<63n)-1n)this.error("wide-integer","BigInt literal exceeds signed Lua integer range.");return this.val(n===-(1n<<63n)?"(-9223372036854775807 - 1)":String(n),I64);}
        return this.unary(e.op,this.jsExpr(e.e));
      case "bin": case "logic": return this.binary(e.op,this.jsExpr(e.l),this.jsExpr(e.r));
      case "arr":
        if (e.items.some(x=>x.spread || x.hueco)) this.error("array-holes","Sparse arrays and spreads require fidelity.");
        return this.collection(e.items.map(x=>this.jsExpr(x.e)));
      case "obj": {
        const fields: [string,Val][] = [];
        for (const p of e.props) {
          if (p.kind !== "prop" || p.computed || p.key.k !== "str") this.error("object-shape","Accessors, computed keys, methods and nonliteral keys need fidelity.");
          fields.push([p.key.v,this.jsExpr(p.value)]);
        }
        return this.collection([],fields);
      }
      case "member":
        if(this.aurora&&!e.optional&&!e.computed&&e.obj.k==="name"&&e.obj.name==="Math"&&e.prop.k==="str"&&e.prop.v==="PI")return this.val("math.pi",{k:"float",value:Math.PI});
        if (e.optional) this.error("optional-chain","Optional chaining needs fidelity.");
        return this.access(this.jsExpr(e.obj),e.computed ? this.jsExpr(e.prop) : this.str(e.prop.k === "str" ? e.prop.v : ""),e.prop.k === "str" ? e.prop.v : undefined);
      case "call":
        if(this.aurora&&!e.optional&&e.callee.k==="member"&&!e.callee.optional&&!e.callee.computed&&e.callee.obj.k==="name"&&e.callee.obj.name==="BigInt"&&e.callee.prop.k==="str"&&e.callee.prop.v==="asIntN"&&e.args.length===2&&!e.args.some(a=>a.spread)&&e.args[0].e.k==="num"&&e.args[0].e.v===64){
          const inner=this.unparen(e.args[1].e);
          if(inner.k==="un"&&inner.op==="-"){const v=this.jsExpr(inner.e);if(v.fact.k!=="i64")this.error("wide-integer","Normalized negation requires BigInt.");return this.val(`(-(${v.code}))`,I64);}
          if(inner.k!=="bin"||!["+","-","*"].includes(inner.op))this.error("wide-integer","Only signed-64 normalization of a proven integer binary operation is direct.");
          const a=this.jsExpr(inner.l),b=this.jsExpr(inner.r);
          if(a.fact.k!=="i64"||b.fact.k!=="i64")this.error("wide-integer","Normalized arithmetic requires BigInt operands.");
          return this.val(`(${a.code} ${inner.op} ${b.code})`,I64);
        }
        if(this.aurora&&!e.optional&&e.callee.k==="name"&&e.callee.name==="Number"&&e.args.length===1&&!e.args[0].spread){
          const v=this.positiveModulo(e.args[0].e);if(v)return v;
          this.error("wide-integer","Number conversion is only direct for a proven normalized positive BigInt modulo.");
        }
        if(this.aurora&&!e.optional&&e.callee.k==="member"&&!e.callee.optional&&!e.callee.computed&&e.callee.obj.k==="arr"&&e.callee.prop.k==="str"&&e.callee.prop.v==="join"&&e.args.length===1&&!e.args[0].spread&&e.args[0].e.k==="str"&&!e.callee.obj.items.some(a=>a.spread||a.hueco)){
          const a=e.callee.obj.items.map(x=>this.jsExpr(x.e));
          if(a.some(v=>!["int","i64","str","bool"].includes(v.fact.k)))this.error("join-value","Only proven scalar array joins are direct.");
          return this.val(`table.concat({ ${a.map(v=>`tostring(${v.code})`).join(", ")} }, ${this.str(e.args[0].e.v).code})`,STR);
        }
        if(this.aurora&&!e.optional&&!e.args.some(x=>x.spread)&&e.callee.k==="member"&&!e.callee.optional&&!e.callee.computed&&e.callee.prop.k==="str"){const key=e.callee.prop.v;return this.hostCall(this.jsExpr(e.callee.obj),key,e.args.map((v,i)=>this.jsArg(v.e,key==="addEventListener"&&i===1)));}
        if (!e.optional && e.callee.k === "name" && !e.args.some(x=>x.spread)) return this.directCall(e.callee.name,e.args.map(x=>this.jsExpr(x.e)));
        return this.error("unknown-call","Host calls, receivers, callbacks and async require fidelity.");
      default: break;
    }
    return this.error("js-expression",`JS expression "${e.k}" needs fidelity (null/undefined, BigInt, coercion, async and APIs are not guessed).`);
  }
  private snapshot() { return this.scopes.map(scope=>new Map([...scope].map(([k,b])=>[k,{...b}]))); }
  private branch(condition: Val, consequent: () => void, alternate: (() => void) | null) {
    if(this.aurora&&condition.fact.k==="host")condition=this.val(`(${condition.code} ${this.js?"!== null":"~= nil"})`,BOOL);
    asBool(condition.fact);
    const before = this.snapshot();
    this.put(this.js ? `if (${condition.code}) {` : `if ${condition.code} then`);
    this.block(consequent);
    const yes = this.snapshot();
    this.scopes = before.map(s=>new Map([...s].map(([k,b])=>[k,{...b}])));
    if (alternate) { this.put(this.js ? "} else {" : "else"); this.block(alternate); }
    const no = this.snapshot();
    this.put(this.js ? "}" : "end");
    for (let i=0;i<this.scopes.length;i++) for (const [k,b] of this.scopes[i]) b.fact = merge(yes[i].get(k)!.fact,no[i].get(k)!.fact,this.aurora);
  }
  private write(names: string[], values: Val[]) {
    if (names.length!==values.length || new Set(names).size!==names.length) this.error("multi-assignment","Unequal or repeated assignment targets need fidelity.");
    const binds=names.map(n=>this.writable(n));
    values.forEach((v,i)=>{if(this.aurora&&["host","maybe-str"].includes(v.fact.k))this.error("host-binding","Bind host receivers in an immutable local declaration.");const f=this.scalar(v).fact,b=binds[i];
      if(b.wide){
        if(f.k!=="i64"&&!(this.js&&f.k==="int"))this.error("wide-integer","Wide integer binding changed numeric domain.");
        if(this.js&&f.k==="int")values[i]=this.val(this.bigCode(v),I64);
        b.fact=I64;
      }else if(b.stable){
        if(f.k!=="int"||f.lo<b.stable.lo||f.hi>b.stable.hi)this.error("capture-invariant","Assignment exceeds the proved captured integer invariant.");
        b.fact=b.stable;
      }else b.fact=f;});
    this.put(this.js ? names.length===1 ? `${names[0]} = ${values[0].code};` : `[${names.join(", ")}] = [${values.map(v=>v.code).join(", ")}];` :
      `${names.join(", ")} = ${values.map(v=>v.code).join(", ")}`);
  }
  private decl(names: string[], values: Val[], constants: boolean[]) {
    if (names.length!==values.length || new Set(names).size!==names.length) this.error("multi-return","Missing values or multiple-return expansion needs fidelity.");
    names.forEach((n,i)=>{
      this.bind(n,this.scalar(values[i]).fact,constants[i]||values[i].fact.k==="host"||values[i].fact.k==="maybe-str");
      if(this.aurora&&values[i].fact.k==="i64"){const b=this.scopes.at(-1)!.get(n)!;b.wide=true;}
      if(this.aurora&&!constants[i]&&values[i].fact.k==="int"){
        const invariant=this.cyclicInvariant(n,values[i].fact as Int);
        if(invariant){const b=this.scopes.at(-1)!.get(n)!;b.stable=invariant;b.fact=invariant;}
        else if(this.js&&this.scopes.length===1&&this.capturedWrites.has(n)){
          const b=this.scopes.at(-1)!.get(n)!;b.wide=true;b.fact=I64;values[i]=this.val(this.bigCode(values[i]),I64);
        }
      }
    });
    if (this.js) {
      // Destructuring keeps simultaneous evaluation, not sequential JS binding init.
      if (constants.some(c=>c !== constants[0])) this.error("mixed-const","Mixed const/mutable declaration requires fidelity.");
      this.put(names.length===1 ? `${constants[0]?"const":"let"} ${names[0]} = ${values[0].code};` :
        `${constants[0]?"const":"let"} [${names.join(", ")}] = [${values.map(v=>v.code).join(", ")}];`);
    } else this.put(`local ${names.map((n,i)=>n+(constants[i]?" <const>":"")).join(", ")} = ${values.map(v=>v.code).join(", ")}`);
  }
  private numericLoop(name: string, start: Val, end: Val, step: number, body: () => void) {
    const a=asInt(start.fact), b=asInt(end.fact);
    if (a.lo !== a.hi || b.lo !== b.hi || !Number.isSafeInteger(step) || step === 0) this.error("loop-range","Loop bounds and step must be exact integers.");
    const finish = b.hi + step;
    if (!Number.isSafeInteger(finish) || Math.abs(b.hi-a.lo) > 1000000) this.error("loop-range","Loop counter range is too large or might lose integer precision.");
    this.name(name);
    // Bounds must be literals in generated JS to preserve Lua's once-only evaluations;
    // the proven exact values are substituted only when not already literal.
    if (this.js) this.put(`for (let ${name} = ${start.code}; ${name} ${step>0?"<=":">="} ${b.hi}; ${name}${step===1?"++":step===-1?"--":step>0?` += ${step}`:` -= ${-step}`}) {`);
    else this.put(`for ${name} = ${start.code}, ${end.code}${step===1?"":`, ${step}`} do`);
    this.loopDepth++;
    this.block(()=>{ this.bind(name,range(Math.min(a.lo,b.lo),Math.max(a.hi,b.hi)),true); body(); });
    this.loopDepth--;
    this.put(this.js?"}":"end");
  }
  private recordLoop(key:string,value:string,obj:Val,body:()=>void){
    if(obj.fact.k!=="record"||!ident.test(obj.code)||!obj.fact.fields.size)this.error("record-loop","Readable pairs/Object.entries requires a nonempty local plain record.");
    const entries=[...obj.fact.fields];
    if(entries.some(([k])=>!ident.test(k)))this.error("record-loop","Readable record iteration requires nonnumeric identifier keys.");
    let fact=entries[0][1];for(const [,v] of entries.slice(1))fact=merge(fact,v,this.aurora);
    this.name(key);this.name(value);
    if(this.js)this.put(`for (const [${key}, ${value}] of Object.entries(${obj.code})) {`);
    else {
      // JS enumeration order is specified for nonnumeric keys; preserve the
      // exact source record insertion order rather than substituting pairs().
      let skip="__seisIndex";while(this.scopes.some(s=>s.has(skip))||skip===key||skip===value)skip+="_";
      this.put(`for ${skip}, ${key} in ipairs({ ${entries.map(([k])=>this.str(k).code).join(", ")} }) do`);
    }
    this.loopDepth++;
    this.block(()=>{this.bind(key,{k:"str",ascii:true},true);this.bind(value,fact,true);if(!this.js)this.put(`local ${value} = ${obj.code}[${key}]`);body();});
    this.loopDepth--;
    this.put(this.js?"}":"end");
  }
  private luaStat(s: Stat) {
    this.at(this.positions?.get(s) ?? ("line" in s ? s.line : undefined));
    switch (s.k) {
      case "local":
        if (s.attribs.some(a=>a==="close")) this.error("to-be-closed","<close> requires fidelity.");
        if (s.exprs.length===1 && s.exprs[0].k==="func" && s.names.length===1) {
          const f=s.exprs[0]; if (f.vararg||(!this.aurora&&f.params.length)) this.error("function-parameters","Parameters/varargs are not proven scalar.");
          this.inferFunction(s.names[0],f.params,()=>f.body.forEach(x=>this.luaStat(x)),f.body.at(-1)?.k==="return"); return;
        }
        this.decl(s.names,s.exprs.map(e=>this.luaExpr(e)),s.attribs.map(a=>a==="const")); return;
      case "assign":
        if(this.aurora&&s.targets.length===1&&s.exprs.length===1&&s.targets[0].k==="index"&&s.targets[0].key.k==="string"){const t=s.targets[0];this.hostWrite(this.luaExpr(t.obj),fromBytes((t.key as Extract<Expr,{k:"string"}>).v),this.luaExpr(s.exprs[0]));return;}
        if (s.targets.some(e=>e.k!=="var")) this.error("mutation","Indexed/table mutation needs alias analysis.");
        this.write(s.targets.map(e=>(e as Extract<Expr,{k:"var"}>).name),s.exprs.map(e=>this.luaExpr(e))); return;
      case "call":
        if (s.e.k==="call" && s.e.fn.k==="var" && s.e.fn.name==="print") { this.put(this.print(s.e.args.map(e=>this.luaExpr(e)))); return; }
        this.put(this.luaExpr(s.e).code+";"); return;
      case "do": this.put("{"); this.block(()=>s.body.forEach(e=>this.luaStat(e))); this.put("}"); return;
      case "if": {
        const visit=(i:number):void=>{const b=s.branches[i];this.branch(this.luaExpr(b.cond),()=>b.body.forEach(x=>this.luaStat(x)),i+1<s.branches.length?()=>visit(i+1):s.orelse?()=>s.orelse!.forEach(x=>this.luaStat(x)):null);}; visit(0);return;
      }
      case "forin": {
        if(this.aurora&&s.names.length===2&&s.exprs.length===1&&s.exprs[0].k==="call"&&s.exprs[0].fn.k==="var"&&s.exprs[0].fn.name==="pairs"&&s.exprs[0].args.length===1){const stat=s.body.length===1?s.body[0]:null;
          const effect=stat?.k==="call"?stat.e:null;
          // Lua pairs order is unspecified; only this bounded shape is proven
          // independent of iteration order: distinct IDs, one listener each.
          if(effect?.k!=="method"||effect.name!=="addEventListener"||effect.obj.k!=="method"||effect.obj.name!=="getElementById"||effect.obj.obj.k!=="var"||effect.obj.obj.name!=="document"||effect.obj.args.length!==1||effect.obj.args[0].k!=="var"||effect.obj.args[0].name!==s.names[0])
            this.error("record-loop-order","Lua pairs order cannot be ported for arbitrary effects. Only distinct-node listener registration is direct.");
          this.recordLoop(s.names[0],s.names[1],this.luaExpr(s.exprs[0].args[0]),()=>s.body.forEach(x=>this.luaStat(x)));return;}
        return this.error("lua-statement","Generic iteration outside plain record pairs requires fidelity.");
      }
      case "fornum": {
        const literal=(e:Expr)=>e.k==="number"||(e.k==="un"&&e.op==="-"&&e.e.k==="number");
        if(!literal(s.to)||(s.step&&!literal(s.step)))this.error("loop-range","Lua bound and step must be literal to preserve once-only evaluation.");
        const step=s.step?asInt(this.luaExpr(s.step).fact):INT(1);
        if(step.lo!==step.hi)this.error("loop-range","Variable loop step requires fidelity.");
        this.numericLoop(s.name,this.luaExpr(s.from),this.luaExpr(s.to),step.lo,()=>s.body.forEach(x=>this.luaStat(x))); return;
      }
      case "break": if(!this.loopDepth)this.error("break","Break must be in a loop."); this.put("break;");return;
      case "return":
        if(s.exprs.length!==1 || !this.returnAllowed)this.error("multiple-return","Only direct single-return functions are supported.");
        this.returnValue(this.luaExpr(s.exprs[0]));return;
      default: this.error("lua-statement",`Statement "${s.k}" requires fidelity.`);
    }
  }
  private functionDecl(name:string,body:()=>void,endsReturn:boolean,params:string[]=[],facts:Fact[]=[]) {
    if((!endsReturn&&!this.aurora) || this.captureDepth!==null || this.loopDepth) this.error("function-shape","Only standalone zero-argument functions ending in one return are direct.");
    this.name(name);
    const oldDepth=this.captureDepth, oldReturn=this.functionReturns, oldAllowed=this.returnAllowed;
    this.put(this.js?`const ${name} = function(${params.join(", ")}) {`:`local ${name} <const> = function(${params.join(", ")})`);
    this.captureDepth=this.scopes.length; this.functionReturns=null; this.returnAllowed=endsReturn;
    this.block(()=>{params.forEach((p,i)=>this.bind(p,facts[i],false));body();});
    const result=endsReturn?this.functionReturns:VOID;
    this.captureDepth=oldDepth;this.functionReturns=oldReturn;this.returnAllowed=oldAllowed;
    if(!result)this.error("function-return","Function lacks a proven return.");
    this.put(this.js?"};":"end");
    this.bind(name,{k:"fn",result,params:facts},true);
  }
  /** Explore only primitive monomorphic signatures. Every successful trial
   * is checked by the original emitter and every later call must match; if
   * a call cannot inhabit the inferred domain the whole conversion refuses.
   * No execution, no partial output, bounded attempts per source. */
  private inferFunction(name:string,params:string[],body:()=>void,endsReturn:boolean){
    if(!params.length){this.functionDecl(name,body,endsReturn);return;}
    if(!this.aurora||params.length>5||new Set(params).size!==params.length)
      this.error("function-parameters","At most five simple parameters can be inferred in Aurora readable mode.");
    const baseline={scopes:this.snapshot(),line:this.line,comment:this.commentIndex,lines:this.lines.length,
      capture:this.captureDepth,returns:this.functionReturns,allowed:this.returnAllowed,loop:this.loopDepth};
    const restore=()=>{this.scopes=baseline.scopes.map(s=>new Map([...s].map(([k,b])=>[k,{...b}])));this.line=baseline.line;this.commentIndex=baseline.comment;this.lines.length=baseline.lines;this.captureDepth=baseline.capture;this.functionReturns=baseline.returns;this.returnAllowed=baseline.allowed;this.loopDepth=baseline.loop;};
    const candidates:Fact[]=[STR,range(Number.MIN_SAFE_INTEGER,Number.MAX_SAFE_INTEGER),BOOL];
    let last:Refusal|undefined;
    const visit=(types:Fact[]):boolean=>{
      if(types.length<params.length){for(const f of candidates)if(visit([...types,f]))return true;return false;}
      if(--this.inferenceBudget<0)this.error("function-budget","Function signature inference budget exhausted; use fidelity.");
      restore();
      try{this.functionDecl(name,body,endsReturn,params,types);return true;}
      catch(e){if(!(e instanceof Refusal))throw e;if(!last||["mutable-closure","host-method","host-property","unknown-global","lua-statement","js-statement"].includes(e.code))last=e;return false;}
    };
    if(!visit([])){restore();this.error("function-parameters",`Cannot prove a common signature for ${name}: ${last?.message??"unknown parameter use"}`);}
  }
  private returnValue(v:Val) {
    if(!this.returnAllowed || this.scopes.length!==this.captureDepth!+1 || this.functionReturns)
      this.error("function-return","Nested/branch/multiple returns require fidelity.");
    this.functionReturns=this.scalar(v).fact;
    this.put(`return ${v.code}${this.js?";":""}`);
  }
  private jsFunction(name:string,f:JFn) {
    if(f.async||f.generator||(!this.aurora&&f.params.length)||f.params.some(p=>p.k!=="name")||f.usaThis||f.usaArguments||f.method||f.name&&f.name!==name) this.error("function-shape","Async, generators, receivers and parameter functions need fidelity.");
    const b=f.body;
    this.inferFunction(name,f.params.map(p=>(p as {k:"name";name:string}).name),()=>{if(Array.isArray(b))b.forEach(x=>this.jsStat(x));else this.returnValue(this.jsExpr(b));},!Array.isArray(b)||b.at(-1)?.k==="return");
  }
  private jsStat(s:JStat) {
    this.at(s.line);
    switch(s.k) {
      case "decl": {
        if(s.kind==="var")this.error("hoisting","var hoisting needs fidelity.");
        if(s.decls.length===1&&s.decls[0].id.k==="name"&&s.decls[0].init?.k==="fn") {
          if(s.kind!=="const")this.error("function-binding","Mutable function binding needs fidelity.");
          this.jsFunction(s.decls[0].id.name,s.decls[0].init);return;
        }
        // The JS grammar initializes separate declarations sequentially.
        // Emit separate locals to retain that order.
        for(const d of s.decls) {
          if(d.id.k==="arr"&&d.init?.k==="arr"&&d.id.items.every(x=>x?.k==="name")&&!d.init.items.some(x=>x.spread||x.hueco)&&d.id.items.length===d.init.items.length) {
            this.decl(d.id.items.map(x=>(x as {k:"name";name:string}).name),d.init.items.map(x=>this.jsExpr(x.e)),d.id.items.map(()=>s.kind==="const"));continue;
          }
          if(d.id.k!=="name"||!d.init)this.error("binding-pattern","Uninitialized, rest/object or dynamic destructuring needs fidelity.");
          this.decl([d.id.name],[this.jsExpr(d.init)],[s.kind==="const"]);
        } return;
      }
      case "expr": {
        const e=s.e;
        if(this.aurora&&e.k==="assign"&&e.op==="="&&e.target.k==="member"&&!e.target.optional&&!e.target.computed&&e.target.prop.k==="str"){this.hostWrite(this.jsExpr(e.target.obj),e.target.prop.v,this.jsExpr(e.value));return;}
        if(e.k==="assign"&&e.target.k==="name"&&e.op==="="){this.write([e.target.name],[this.jsExpr(e.value)]);return;}
        if(e.k==="assign"&&e.target.k==="name"&&["+=","-=","*=","%="].includes(e.op)) {this.write([e.target.name],[this.binary(e.op[0],this.jsExpr(e.target),this.jsExpr(e.value))]);return;}
        if(e.k==="upd"&&e.e.k==="name"){this.write([e.e.name],[this.binary(e.op==="++"?"+":"-",this.jsExpr(e.e),this.val("1",INT(1)))]);return;}
        if(e.k==="call"&&!e.optional&&!e.args.some(x=>x.spread)&&e.callee.k==="member"&&!e.callee.optional&&!e.callee.computed&&e.callee.obj.k==="name"&&e.callee.obj.name==="console"&&e.callee.prop.k==="str"&&e.callee.prop.v==="log"){
          this.put(this.print(e.args.map(x=>this.jsExpr(x.e))));return;
        }
        if(e.k!=="call")this.error("expression-statement","Only assignment and known calls can be direct statements.");
        const call=this.jsExpr(e).code;this.put(call.startsWith("(")?";"+call:call);return;
      }
      case "block": this.put("do");this.block(()=>s.body.forEach(x=>this.jsStat(x)));this.put("end");return;
      case "if": this.branch(this.jsExpr(s.c),()=>this.jsBody(s.then),s.alt?()=>this.jsBody(s.alt!):null);return;
      case "forof": {
        const d=s.left,r=s.right;
        if(this.aurora&&!s.await&&d.k==="decl"&&d.kind==="const"&&d.decls.length===1&&d.decls[0].id.k==="arr"&&d.decls[0].id.items.length===2&&d.decls[0].id.items.every(x=>x?.k==="name")&&r.k==="call"&&!r.optional&&r.callee.k==="member"&&!r.callee.optional&&!r.callee.computed&&r.callee.obj.k==="name"&&r.callee.obj.name==="Object"&&r.callee.prop.k==="str"&&r.callee.prop.v==="entries"&&r.args.length===1&&!r.args[0].spread){
          const [a,b]=d.decls[0].id.items as {k:"name";name:string}[];
          this.recordLoop(a.name,b.name,this.jsExpr(r.args[0].e),()=>this.jsBody(s.body));return;
        }
        return this.error("js-statement","Generic iteration outside plain record Object.entries requires fidelity.");
      }
      case "for": {
        const d=s.init,t=s.test,u=s.update;
        if(d?.k!=="decl"||d.kind!=="let"||d.decls.length!==1||d.decls[0].id.k!=="name"||!d.decls[0].init||t?.k!=="bin"||t.l.k!=="name"||u?.k!=="upd"||u.e.k!=="name")this.error("loop-shape","Only bounded canonical for loops are direct.");
        const n=d.decls[0].id.name;
        if(t.l.name!==n||u.e.name!==n||!["<","<=",">",">="].includes(t.op))this.error("loop-shape","Loop counter and bounds do not match.");
        const step=u.op==="++"?1:-1;
        if((step>0)!==t.op.startsWith("<"))this.error("loop-shape","Loop direction is not finite.");
        const end=this.jsExpr(t.r), bound=asInt(end.fact);
        // Only constant numeric literal bounds, not dynamic values that the loop could change.
        if(t.r.k!=="num"||bound.lo!==bound.hi)this.error("loop-range","JS loop bound must be a literal, since Lua evaluates once.");
        const adjust=t.op==="<"?-1:t.op===">"?1:0;
        this.numericLoop(n,this.jsExpr(d.decls[0].init),this.val(String(bound.lo+adjust),INT(bound.lo+adjust)),step,()=>this.jsBody(s.body));return;
      }
      case "break": if(s.label||!this.loopDepth)this.error("break","Labeled break or break outside loop needs fidelity.");this.put("break");return;
      case "return":
        if(!s.value||!this.returnAllowed)this.error("function-return","Only direct single-return functions supported.");this.returnValue(this.jsExpr(s.value));return;
      case "fn": if(this.aurora){this.jsFunction(s.name,s.fn);return;}return this.error("js-statement","Hoisted declarations are not portable in this mode.");
      case "empty": return;
      // Hoisted declarations are not approximated using Lua local functions.
      default: this.error("js-statement",`Statement "${s.k}" requires fidelity.`);
    }
  }
  private jsBody(s:JStat) { if(s.k==="block")s.body.forEach(x=>this.jsStat(x));else if(s.k==="decl")this.error("scope","Lexical declaration outside JS block is invalid.");else this.jsStat(s); }
  private scanWrites(root:unknown){
    if(!this.aurora)return;
    const add=(name:string,value:unknown,depth:number)=>{let a=this.writes.get(name);if(!a)this.writes.set(name,a=[]);a.push(value);if(depth>0)this.capturedWrites.add(name);};
    const walk=(x:any,depth=0)=>{
      if(!x||typeof x!=="object")return;
      if(x.k==="func"||x.k==="fn")depth++;
      if(x.k==="assign"){
        if(Array.isArray(x.targets))x.targets.forEach((t:any,i:number)=>{if(t.k==="var")add(t.name,x.targets.length===x.exprs.length?x.exprs[i]:null,depth);});
        else if(x.target?.k==="name")add(x.target.name,x.op==="="?x.value:null,depth);
      }else if(x.k==="upd"&&x.e?.k==="name")add(x.e.name,null,depth);
      for(const child of Object.values(x))walk(child,depth);
    };
    walk(root);
  }
  private cyclicInvariant(name:string,initial:Int):Int|undefined{
    const writes=this.writes.get(name);
    if(!writes?.length)return;
    let bound:Int|undefined;
    for(const raw of writes){
      const unwrap=(e:any):any=>e?.k==="paren"?unwrap(e.e):e;
      const x=unwrap(raw),l=unwrap(x?.l),r=unwrap(x?.r),own=unwrap(l?.l),den=unwrap(l?.r);
      if(x?.k!=="bin"||x.op!=="+"||l?.k!=="bin"||l.op!=="%"||!["var","name"].includes(own?.k)||own.name!==name||!["number","num"].includes(r?.k))return;
      const base=Number(r.v);
      if(!Number.isSafeInteger(base)||base<0)return;
      const arr=den?.k==="un"&&den.op==="#"&&unwrap(den.e)?.k==="var"?unwrap(den.e).name:
        den?.k==="member"&&!den.optional&&!den.computed&&unwrap(den.obj)?.k==="name"&&den.prop?.k==="str"&&den.prop.v==="length"?unwrap(den.obj).name:null;
      if(!arr||this.writes.has(arr))return;
      const b=this.scopes.flatMap(s=>[s.get(arr)]).find(Boolean);
      if(b?.fact.k!=="array"||!b.fact.items.length)return;
      const hi=base+b.fact.items.length-1;
      if(!Number.isSafeInteger(hi))return;
      if(bound&&(bound.lo!==base||bound.hi!==hi))return;
      bound=range(base,hi);
    }
    if(!bound||initial.lo<bound.lo||initial.hi>bound.hi)return;
    return bound;
  }
  runLua(stats:Stat[]) { this.scanWrites(stats);stats.forEach(s=>this.luaStat(s));return this.finish(); }
  runJS(stats:JStat[]) { this.scanWrites(stats);stats.forEach(s=>this.jsStat(s));return this.finish(); }
  private finish() { this.commentThrough(Infinity);return this.lines.join("\n")+(this.lines.length?"\n":""); }
  diagnose(e:unknown): never {
    if(e instanceof Refusal) {if(e.line===1)e.line=this.line;throw e;}
    throw e;
  }
}

/** No evaluation of source; callers may offer fidelity as an explicit fallback. */
export function translateReadable(source:string,from:ReadableLanguage,options:ReadableOptions={}):ReadableResult{
  const assisted=options.profile==="aurora"&&options.localizedHelpers===true;
  if(assisted&&from==="javascript"&&(isGameReadableSource(source)||source.includes(gameHelperStart.trim()))){
    const r=reverseGameJavascript(source);return r.ok?{ok:true,code:r.code,strategy:"readable",diagnostics:[],helpers:r.helpers}:{ok:false,code:null,strategy:"readable",diagnostics:[{code:"localized-helper-reverse",line:r.line,message:r.message}]};
  }
  const direct=translateDirectReadable(source,from,options);
  if(!direct.ok&&assisted&&from==="lua"){
    const r=translateGameLua(source);
    if(r.ok)return {ok:true,code:r.code,strategy:"readable",diagnostics:[],helpers:r.helpers};
    return {ok:false,code:null,strategy:"readable",diagnostics:[{code:"localized-helper-refusal",line:r.line,message:r.message}]};
  }
  return direct;
}
function translateDirectReadable(source:string, from:ReadableLanguage,options:ReadableOptions={}):ReadableResult {
  const comments:SourceComment[]=[];
  let emitter:Emitter|undefined;
  try {
    if(source.startsWith("#!"))refuse("shebang","Executable shebang cannot be ported without an explicit host.");
    if(source.length>262144)refuse("source-limit","Readable input exceeds 256 KiB.");
    if(from==="lua") {
      // The fidelity lexer represents byte strings; raw byte escapes and line
      // terminator normalization cannot be recovered from cooked AST values.
      if(/\\(?:x[0-9a-fA-F]|[0-9])/.test(source)||source.includes("\r"))refuse("string-encoding","Lua byte escapes and CR normalization require fidelity.");
      tokenize(source,comments);
      const positions=new WeakMap<Stat,number>();
      emitter=new Emitter("javascript",comments,positions,options);
      return {ok:true,code:emitter.runLua(new Parser(source,positions).parseChunk()),strategy:"readable",diagnostics:[]};
    }
    tokenizeJs(source,comments);
    emitter=new Emitter("lua",comments,undefined,options);
    return {ok:true,code:emitter.runJS(parseJs(source).body),strategy:"readable",diagnostics:[]};
  }catch(e) {
    try{emitter?.diagnose(e);}catch(x){e=x;}
    const line=e instanceof Refusal?e.line:typeof e==="object"&&e!==null&&"line" in e?Number(e.line)||1:1;
    return {ok:false,code:null,strategy:"readable",diagnostics:[{code:e instanceof Refusal?e.code:"parse-error",line,message:e instanceof Error?e.message:String(e)}]};
  }
}
