/** Structured Lua source emission for the larger Aurora games.
 * The output is ordinary JavaScript statements/functions, with explicit local
 * named helpers for the differing Lua semantics. No H/J calls or opaque
 * program wrapper. Deliberately refuses unimplemented syntax/API shapes.
 */
import {Parser,type Expr,type Stat,type ExprFunc} from "./parser.ts";
import {tokenize,fromBytes,toBytes,type SourceComment} from "./lexer.ts";
import {gameHelperStart,gameHelperEnd,gameHelpers} from "./readableGameHelpers.ts";

export type GameReadableResult={ok:true;code:string;helpers:string[]}|{ok:false;code:null;message:string;line:number};
const globalNames=new Set(["document","window","tostring","tonumber","type","print","pcall","ipairs","math","string","table","setInterval","setTimeout","clearInterval","clearTimeout"]);
const directGlobals:Record<string,string>={tostring:"luaText",tonumber:"luaToNumber",type:"luaType",print:"luaPrint",pcall:"luaPcall",ipairs:"luaIpairs",setInterval:"luaSetInterval",setTimeout:"luaSetTimeout",clearInterval:"luaClearInterval",clearTimeout:"luaClearTimeout"};
const namespaces:Record<string,Record<string,string>>={math:{floor:"luaFloor",ceil:"luaCeil",min:"luaMin",max:"luaMax",abs:"luaAbs",sin:"luaSin",cos:"luaCos",random:"luaRandom"},string:{format:"luaFormat"},table:{concat:"luaTableConcat"}};
const binary:Record<string,string>={"+":"luaAdd","-":"luaSub","*":"luaMul","/":"luaDiv","^":"luaPow","%":"luaMod","..":"luaConcat","==":"luaEqual","~=":"luaEqual","<":"luaCompare","<=":"luaCompare",">":"luaCompare",">=":"luaCompare"};
const jsReserved=new Set(("await break case catch class const continue debugger default delete do else enum export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield eval arguments undefined NaN Infinity Map Number String BigInt Symbol Math DataView ArrayBuffer Set console document window").split(" "));
const ident=/^[A-Za-z_][A-Za-z0-9_]*$/;
const methodNames=new Set(["getElementById","getAttribute","setAttribute","getBoundingClientRect","addEventListener","preventDefault","getItem","setItem","match","gmatch"]);
const knownSingleGlobals=new Set(["tostring","tonumber","type","math","string","table","setTimeout","setInterval"]);
class GameRefusal extends Error{readonly line:number;constructor(message:string,line:number){super(message);this.line=line;}}
class GameEmitter {
  private scopes:Map<string,string>[]=[new Map()];
  private occupied=new Set<string>();
  private lines:string[]=[];
  private usedHelpers=new Set<string>();
  private nextTemp=0;
  private currentLine=1;
  private nextComment=0;
  
  private comments:SourceComment[];private positions:WeakMap<Stat,number>;constructor(comments:SourceComment[],positions:WeakMap<Stat,number>){this.comments=comments;this.positions=positions;}
  error(message:string):never{throw new GameRefusal(message,this.currentLine);}
  helper(name:string){this.usedHelpers.add(name);return name;}
  indent(){return "  ".repeat(this.scopes.length-1);}
  put(s:string){this.lines.push(this.indent()+s);}
  block(fn:()=>void){this.scopes.push(new Map());try{fn();}finally{this.scopes.pop();}}
  at(s:Stat){this.currentLine=this.positions.get(s)??("line" in s?s.line:this.currentLine);this.commentThrough(this.currentLine);}
  commentThrough(line:number){while(this.nextComment<this.comments.length&&this.comments[this.nextComment].line<=line){const c=this.comments[this.nextComment++];for(const r of c.text.split(/\r\n|[\n\r\u2028\u2029]/))this.put("//"+(r.startsWith(" ")||!r?r:" "+r));}}
  binding(name:string):string|undefined{for(let i=this.scopes.length-1;i>=0;i--){const n=this.scopes[i].get(name);if(n)return n;}}
  resolve(name:string,assign=false):string{
    const n=this.binding(name);if(n)return n;
    if(assign)this.error("Global assignment not permitted in readable game profile: "+name);
    if(directGlobals[name])return this.helper(directGlobals[name]);
    if(name==="document"||name==="window")return name;
    return this.error("Name outside readable game profile: "+name);
  }
  bind(name:string):string{
    if(!ident.test(name))this.error("Invalid Lua identifier: "+name);
    let n=name;
    if(jsReserved.has(n)||n.startsWith("lua")||n.startsWith("__seis"))n="_"+n;
    while(this.occupied.has(n))n+="_";
    this.occupied.add(n);this.scopes.at(-1)!.set(name,n);return n;
  }
  temp(){let name="__seis"+(++this.nextTemp);while(this.occupied.has(name))name+="_";this.occupied.add(name);return name;}
  str(s:string){const text=fromBytes(s);if(toBytes(text)!==s)this.error("Binary Lua strings need Fidelity.");return JSON.stringify(text);}
  globalPath(e:Expr):string|undefined{
    if(e.k==="index"&&e.obj.k==="var"&&!this.binding(e.obj.name)&&e.key.k==="string"){
      const namespace=namespaces[e.obj.name],name=fromBytes(e.key.v);
      if(e.obj.name==="math"&&name==="pi")return "Math.PI";
      if(namespace)return namespace[name]?this.helper(namespace[name]):this.error("Standard library method not in readable profile: "+e.obj.name+"."+name);
    }
  }
  isCall(e:Expr){return e.k==="call"||e.k==="method";}
  single(e:Expr):boolean{
    if(e.k==="method")return false;
    if(e.k!=="call")return true;
    if(e.fn.k==="var")return !this.binding(e.fn.name)&&knownSingleGlobals.has(e.fn.name);
    if(e.fn.k==="index"&&e.fn.obj.k==="var"&&!this.binding(e.fn.obj.name)&&namespaces[e.fn.obj.name])return true;
    return false;
  }
  scalar(e:Expr):string{
    const value=this.raw(e);
    return this.isCall(e)&&!this.single(e)?this.helper("luaFirst")+"("+value+")":value;
  }
  values(es:Expr[]):string[]{
    return es.map((e,i)=>i===es.length-1&&this.isCall(e)&&!this.single(e)?"..."+this.helper("luaResults")+"("+this.raw(e)+")":this.scalar(e));
  }
  raw(e:Expr):string{
    switch(e.k){
      case "nil":return "null";
      case "true":case "false":return e.k;
      case "number":
        if(typeof e.v==="bigint")return String(e.v)+"n";
        if(!Number.isFinite(e.v))this.error("Nonfinite numeric literal needs Fidelity.");
        return Object.is(e.v,-0)?"-0":String(e.v);
      case "string":return this.str(e.v);
      case "var":return this.resolve(e.name);
      case "paren":return "("+this.scalar(e.e)+")";
      case "un":{
        const a=this.scalar(e.e);
        if(e.op==="not")return "!"+this.helper("luaTruthy")+"("+a+")";
        if(e.op==="-")return this.helper("luaNeg")+"("+a+")";
        if(e.op==="#")return this.helper("luaLength")+"("+a+")";
        return this.error("Unary operator needs Fidelity: "+e.op);
      }
      case "and":case "or":return this.helper(e.k==="and"?"luaAnd":"luaOr")+"("+this.scalar(e.l)+", () => "+this.scalar(e.r)+")";
      case "bin":{
        const f=binary[e.op];if(!f)this.error("Binary operator needs Fidelity: "+e.op);
        const a=this.scalar(e.l),b=this.scalar(e.r),args=f==="luaCompare"?JSON.stringify(e.op)+", "+a+", "+b:a+", "+b;
        return (e.op==="~="?"!":"")+this.helper(f)+"("+args+")";
      }
      case "table":{
        if(e.items.every(i=>i.key===null))return this.helper("luaArray")+"(["+this.values(e.items.map(i=>i.value)).join(", ")+"])";
        if(e.items.some(i=>i.key===null))this.error("Mixed keyed and positional table needs Fidelity.");
        return this.helper("luaTable")+"(["+e.items.map(i=>"["+this.scalar(i.key!)+", "+this.scalar(i.value)+"]").join(", ")+"])";
      }
      case "index":{
        const p=this.globalPath(e);if(p)return p;
        if(e.obj.k==="var"&&!this.binding(e.obj.name)&&e.obj.name==="window"&&(e.key.k!=="string"||!["localStorage","innerWidth","innerHeight"].includes(fromBytes(e.key.v))))this.error("Window property outside readable game profile.");
        return this.helper("luaGet")+"("+this.scalar(e.obj)+", "+this.scalar(e.key)+")";
      }
      case "call":{
        // No dynamic access to globals. All native and standard library
        // methods are statically enumerated; local functions remain Lua values.
        const fn=this.scalar(e.fn);
        return fn+"("+this.values(e.args).join(", ")+")";
      }
      case "method":{
        if(!methodNames.has(e.name))this.error("Host/string method outside readable game profile: "+e.name);
        const literal=(i:number)=>e.args[i]?.k==="string"?fromBytes((e.args[i] as Extract<Expr,{k:"string"}>).v):null;
        const key=literal(0);
        if(e.name==="setAttribute"&&key!==null&&!/^(?:class|id|title|style|aria-[\w-]+|data-[\w-]+)$/.test(key))this.error("Attribute outside bounded readable game profile: "+key);
        if(e.name==="setAttribute"&&key==="style"&&literal(1)!==null&&/url\s*\(|@import|expression\s*\(/i.test(literal(1)!))this.error("External CSS outside readable game profile.");
        if(e.name==="addEventListener"&&(e.args.length!==2||key!==null&&!["click","keydown","keyup","mousedown","mouseup","touchstart","touchend","touchcancel","blur","mouseleave"].includes(key)))this.error("Event outside readable game profile.");
        if(["getElementById","getItem","getAttribute","match","gmatch"].includes(e.name)&&e.args.length!==1)this.error("Method argument count outside readable game profile: "+e.name);
        return this.helper("luaMethod")+"("+[this.scalar(e.obj),JSON.stringify(e.name),...this.values(e.args)].join(", ")+")";
      }
      case "func":return this.fn(e);
      default:return this.error("Lua expression outside readable game profile: "+e.k);
    }
  }
  fn(e:ExprFunc):string{
    if(e.vararg)this.error("Varargs need Fidelity.");
    const start=this.lines.length,depth=this.indent();
    let params:string[]=[];
    this.block(()=>{params=e.params.map(p=>this.bind(p));for(const s of e.body)this.stat(s);});
    const body=this.lines.splice(start).join("\n");
    return "function("+params.join(", ")+") {\n"+body+"\n"+depth+"}";
  }
  stat(s:Stat){
    this.at(s);
    switch(s.k){
      case "local":{
        if(s.attribs.some(Boolean))this.error("Attributed local declarations need Fidelity.");
        if(s.names.length===1&&s.exprs.length===1&&s.exprs[0].k==="func"){
          const f=s.exprs[0],n=this.bind(s.names[0]);
          this.put("let "+n+" = "+this.fn(f)+";");return;
        }
        const values=this.values(s.exprs),names=s.names.map(n=>this.bind(n));
        if(names.length===1&&values.length<=1&&!values[0]?.startsWith("...")){this.put("let "+names[0]+" = "+(values[0]??"null")+";");return;}
        this.put("let ["+names.join(", ")+"] = ["+values.join(", ")+"];");return;
      }
      case "assign":{
        for(const t of s.targets)if(t.k==="index"&&t.obj.k==="var"&&!this.binding(t.obj.name)&&["window","document"].includes(t.obj.name))this.error("Direct global host property write outside readable profile.");
        const rhs=this.values(s.exprs);
        if(s.targets.length===1&&rhs.length===1&&!rhs[0].startsWith("...")){
          const t=s.targets[0];if(t.k==="var"){this.put(this.resolve(t.name,true)+" = "+rhs[0]+";");return;}
          if(t.k==="index"){this.put(this.helper("luaSet")+"("+this.scalar(t.obj)+", "+this.scalar(t.key)+", "+rhs[0]+");");return;}
          this.error("Unsupported Lua assignment target.");
        }
        if(s.targets.every(t=>t.k==="var")&&new Set(s.targets.map(t=>(t as Extract<Expr,{k:"var"}>).name)).size===s.targets.length){
          this.put("["+s.targets.map(t=>this.resolve((t as Extract<Expr,{k:"var"}>).name,true)).join(", ")+"] = ["+rhs.join(", ")+"];");return;
        }
        // Lua evaluates all indexed LHS addresses before performing writes.
        const refs=s.targets.map(t=>{
          if(t.k==="var")return {name:this.resolve(t.name,true)};
          if(t.k!=="index")this.error("Unsupported Lua assignment target.");
          const obj=this.temp(),key=this.temp();
          this.put("const "+obj+" = "+this.scalar(t.obj)+";");this.put("const "+key+" = "+this.scalar(t.key)+";");
          return {obj,key};
        });
        const slots=s.targets.map(()=>this.temp());this.put("const ["+slots.join(", ")+"] = ["+rhs.join(", ")+"];");
        for(let i=refs.length-1;i>=0;i--){const r=refs[i];r.name?this.put(r.name+" = "+slots[i]+";"):this.put(this.helper("luaSet")+"("+r.obj+", "+r.key+", "+slots[i]+");");}
        return;
      }
      case "return":{
        if(!s.exprs.length){this.put("return "+this.helper("luaMulti")+"();");return;}
        if(s.exprs.length===1){this.put("return "+this.raw(s.exprs[0])+";");return;}
        this.put("return "+this.helper("luaMulti")+"("+this.values(s.exprs).join(", ")+");");return;
      }
      case "call":this.put(this.raw(s.e)+";");return;
      case "if":{
        for(let i=0;i<s.branches.length;i++){
          const b=s.branches[i];
          this.put((i?"} else if (":"if (")+this.helper("luaTruthy")+"("+this.scalar(b.cond)+")) {");
          this.block(()=>b.body.forEach(x=>this.stat(x)));
        }
        if(s.orelse){this.put("} else {");this.block(()=>s.orelse!.forEach(x=>this.stat(x)));}
        this.put("}");return;
      }
      case "while":this.put("while ("+this.helper("luaTruthy")+"("+this.scalar(s.cond)+")) {");this.block(()=>s.body.forEach(x=>this.stat(x)));this.put("}");return;
      case "do":this.put("{");this.block(()=>s.body.forEach(x=>this.stat(x)));this.put("}");return;
      case "break":this.put("break;");return;
      case "fornum":{
        const args=[this.scalar(s.from),this.scalar(s.to),...(s.step?[this.scalar(s.step)]:[])];
        this.scopes.push(new Map());const n=this.bind(s.name);this.scopes.pop();
        this.put("for (let "+n+" of "+this.helper("luaRange")+"("+args.join(", ")+")) {");
        this.block(()=>{this.scopes.at(-1)!.set(s.name,n);s.body.forEach(x=>this.stat(x));});this.put("}");return;
      }
      case "forin":{
        if(s.exprs.length!==1)this.error("Generic iterator tuple needs Fidelity.");
        const e=s.exprs[0];let iterator:string,tuple:boolean;
        if(e.k==="call"&&e.fn.k==="var"&&e.fn.name==="ipairs"&&!this.binding("ipairs")&&e.args.length===1){
          iterator=this.helper("luaIpairs")+"("+this.scalar(e.args[0])+")";tuple=true;
        }else if(e.k==="method"&&e.name==="gmatch"&&s.names.length===1&&e.args.length===1){
          iterator=this.helper("luaGmatch")+"("+this.scalar(e.obj)+", "+this.scalar(e.args[0])+")";tuple=false;
        }else return this.error("Only ipairs and bounded string.gmatch iterators are direct.");
        this.scopes.push(new Map());const names=s.names.map(n=>this.bind(n));this.scopes.pop();
        this.put("for (let "+(tuple?"["+names.join(", ")+"]":names[0])+" of "+iterator+") {");
        this.block(()=>{s.names.forEach((n,i)=>this.scopes.at(-1)!.set(n,names[i]));s.body.forEach(x=>this.stat(x));});this.put("}");return;
      }
      default:this.error("Lua statement outside readable game profile: "+s.k);
    }
  }
  run(stats:Stat[]):GameReadableResult{
    for(const s of stats)this.stat(s);this.commentThrough(Infinity);
    return {ok:true,code:this.lines.join("\n")+"\n\n"+gameHelperStart+gameHelpers+gameHelperEnd,helpers:["Lua table indexing","signed64 and float operators","truthiness and multiple returns","bounded loops and standard string/math functions","native Aurora DOM, events, storage and timers"]};
  }
}
export function translateGameLua(source:string):GameReadableResult{
  try{
    if(source.length>48000)return {ok:false,code:null,message:"Source exceeds the bounded game readable profile.",line:1};
    if(source.startsWith("#!")||/\\(?:x[0-9a-fA-F]|[0-9])/.test(source)||source.includes("\r"))return {ok:false,code:null,message:"Byte-escaped, shebang or CR source needs Fidelity.",line:1};
    const comments:SourceComment[]=[],positions=new WeakMap<Stat,number>();
    const tokens=tokenize(source,comments);
    if(tokens.some((x,i)=>x.text==="local"&&tokens[i+1]?.kind==="name"&&tokens[i+2]?.text==="="&&tokens[i+3]?.text==="function"))return {ok:false,code:null,message:"Use explicit local function declaration for recursive scope in this readable profile.",line:1};
    return new GameEmitter(comments,positions).run(new Parser(source,positions).parseChunk());
  }catch(e){return {ok:false,code:null,message:e instanceof Error?e.message:String(e),line:e instanceof GameRefusal?e.line:1};}
}
