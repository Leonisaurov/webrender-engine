/** Invert the editable structured game profile, not a hidden original source.
 * The localized helper definitions must remain authentic; the body is parsed
 * structurally and translated. Unknown JS behavior fails without partial code.
 */
import {parseJs,type JExpr,type JStat,type JFn,type JPat,type JArg} from "./jsParser.ts";
import {tokenizeJs} from "./jsLexer.ts";
import type {SourceComment} from "./lexer.ts";
import {gameHelperStart,gameHelperEnd,gameHelpers} from "./readableGameHelpers.ts";
import type {GameReadableResult} from "./readableGame.ts";
const suffix=gameHelperStart+gameHelpers+gameHelperEnd;
export function isGameReadableSource(source:string){return source.endsWith(suffix);}
const bin:Record<string,string>={luaAdd:"+",luaSub:"-",luaMul:"*",luaDiv:"/",luaPow:"^",luaMod:"%",luaConcat:"..",luaEqual:"=="};
const builtins:Record<string,string>={luaText:"tostring",luaToNumber:"tonumber",luaType:"type",luaPrint:"print",luaPcall:"pcall",luaFloor:"math.floor",luaCeil:"math.ceil",luaMax:"math.max",luaMin:"math.min",luaAbs:"math.abs",luaSin:"math.sin",luaCos:"math.cos",luaRandom:"math.random",luaFormat:"string.format",luaTableConcat:"table.concat",luaSetTimeout:"setTimeout",luaSetInterval:"setInterval",luaClearTimeout:"clearTimeout",luaClearInterval:"clearInterval"};
const keywords=new Set(("and break do else elseif end false for function goto if in local nil not or repeat return then true until while").split(" "));
const ident=/^[A-Za-z_][A-Za-z0-9_]*$/;
const methodNames=new Set(["getElementById","getAttribute","setAttribute","getBoundingClientRect","addEventListener","preventDefault","getItem","setItem","match","gmatch"]);
class ReverseRefusal extends Error {readonly line:number;constructor(message:string,line:number){super(message);this.line=line;}}
class Reverse {
  private scopes:Set<string>[]=[new Set()];
  private constants=new Set<string>();
  private lines:string[]=[];
  private line=1;
  private comment=0;
  private comments:SourceComment[];
  constructor(comments:SourceComment[]){this.comments=comments;}
  error(s:string):never{throw new ReverseRefusal(s,this.line);}
  put(s:string){this.lines.push("  ".repeat(this.scopes.length-1)+s);}
  block(fn:()=>void){this.scopes.push(new Set());try{fn();}finally{this.scopes.pop();}}
  at(line:number){this.line=line;this.commentsThrough(line);}
  commentsThrough(line:number){while(this.comment<this.comments.length&&this.comments[this.comment].line<=line){const c=this.comments[this.comment++];for(const r of c.text.split(/\r\n|[\n\r\u2028\u2029]/))this.put("--"+(r.startsWith(" ")||!r?r:" "+r));}}
  q(s:string){return '"'+s.replace(/[\x00-\x1f\x7f"\\]/g,c=>c==='"'||c==="\\"?"\\"+c:c==="\n"?"\\n":c==="\r"?"\\r":c==="\t"?"\\t":"\\x"+c.charCodeAt(0).toString(16).padStart(2,"0"))+'"';}
  validName(n:string){if(!ident.test(n)||keywords.has(n)||n.startsWith("lua"))this.error("Binding outside reversible readable profile: "+n);return n;}
  bind(n:string,constant=false){this.validName(n);if(this.scopes.at(-1)!.has(n))this.error("Redeclared JS binding needs Fidelity: "+n);this.scopes.at(-1)!.add(n);if(constant)this.constants.add(n);return n;}
  bound(n:string){return this.scopes.some(s=>s.has(n));}
  name(n:string){if(n==="document"||n==="window"||this.bound(n))return n;return this.error("Unknown JS name outside localized helper profile: "+n);}
  unparen(e:JExpr):JExpr{return e.k==="paren"?this.unparen(e.e):e;}
  callIs(e:JExpr,name:string){e=this.unparen(e);return e.k==="call"&&!e.optional&&e.callee.k==="name"&&e.callee.name===name;}
  args(args:JArg[]):string[]{
    return args.map((a,i)=>{
      if(!a.spread)return this.expr(a.e);
      const e=this.unparen(a.e);
      if(i!==args.length-1||e.k!=="call"||e.optional||e.callee.k!=="name"||e.callee.name!=="luaResults"||e.args.length!==1||e.args[0].spread)this.error("Only explicit tail multiple-return expansion is reversible.");
      return this.expr(e.args[0].e);
    });
  }
  prefixExpr(obj:JExpr):string{const x=this.unparen(obj);if(x.k==="call"&&x.callee.k==="name"&&x.callee.name==="luaFirst"&&x.args.length===1&&!x.args[0].spread)return this.expr(x.args[0].e);return ["str","num","bigint","bool","arr","fn","null","undef"].includes(x.k)?"("+this.expr(obj)+")":this.expr(obj);}
  field(obj:JExpr,key:JExpr){
    const o=this.prefixExpr(obj);
    return key.k==="str"&&ident.test(key.v)&&!keywords.has(key.v)?o+"."+key.v:o+"["+this.expr(key)+"]";
  }
  fn(f:JFn,declName?:string):string{
    if(f.async||f.generator||f.usaThis||f.usaArguments||f.params.some(p=>p.k!=="name")||!Array.isArray(f.body))this.error("JS function shape is outside the reversible game profile.");
    const params=f.params.map(p=>(p as Extract<JPat,{k:"name"}>).name),body=f.body;
    const pos=this.lines.length,depth="  ".repeat(this.scopes.length-1);
    this.block(()=>{params.forEach(n=>this.bind(n));body.forEach(s=>this.stat(s));});
    const text=this.lines.splice(pos).join("\n");
    return "function"+(declName?" "+declName:"")+"("+params.join(", ")+")\n"+text+"\n"+depth+"end";
  }
  expr(e:JExpr):string{
    switch(e.k){
      case "bigint":{const n=BigInt(e.v);if(n>9223372036854775807n||n<-(1n<<63n))this.error("BigInt outside signed64 range.");return String(n);}
      case "num":if(!Number.isFinite(e.v))this.error("Nonfinite literal needs Fidelity.");return Object.is(e.v,-0)?"-0.0":String(e.v)+(Number.isInteger(e.v)&&!String(e.v).includes("e")?".0":"");
      case "str":return this.q(e.v);
      case "bool":return String(e.v);
      case "null":case "undef":return "nil";
      case "name":return this.name(e.name);
      case "paren":return "("+this.expr(e.e)+")";
      case "fn":return this.fn(e);
      case "arr":if(e.items.some(a=>a.hueco))this.error("Sparse JS array cannot be reversed.");return "{ "+this.args(e.items).join(", ")+" }";
      case "member":if(!e.optional&&!e.computed&&e.obj.k==="name"&&e.obj.name==="Math"&&e.prop.k==="str"&&e.prop.v==="PI")return "math.pi";return this.error("Use luaGet for explicit table/DOM indexing in the readable game profile.");
      case "un":{
        if(e.op==="-"&&e.e.k==="bigint"){const v=-BigInt(e.e.v);if(v===-(1n<<63n))return "(-9223372036854775807 - 1)";if(v<-(1n<<63n)||v>9223372036854775807n)this.error("BigInt outside signed64 range.");return String(v);}
        const operand=this.unparen(e.e);
        if(e.op==="!"&&operand.k==="call"&&!operand.optional&&operand.callee.k==="name"&&operand.callee.name==="luaEqual"&&operand.args.length===2&&!operand.args.some(a=>a.spread))return "("+this.expr(operand.args[0].e)+" ~= "+this.expr(operand.args[1].e)+")";
        if(e.op==="!"&&this.callIs(operand,"luaTruthy"))return "(not "+this.expr((operand as Extract<JExpr,{k:"call"}>).args[0].e)+")";
        return this.error("JS unary operation outside explicit helper profile: "+e.op);
      }
      case "call":{
        if(e.optional)this.error("Optional chaining needs Fidelity.");
        if(e.callee.k!=="name")this.error("Only localized helper and local function calls are reversible.");
        const name=e.callee.name,args=e.args;
        const noSpread=()=>{if(args.some(x=>x.spread))this.error("Unexpected spread in "+name);};
        if(bin[name]){noSpread();if(args.length!==2)this.error("Wrong argument count for "+name);return "("+this.expr(args[0].e)+" "+bin[name]+" "+this.expr(args[1].e)+")";}
        if(name==="luaCompare"){noSpread();if(args.length!==3||args[0].e.k!=="str"||!["<","<=",">",">="].includes(args[0].e.v))this.error("Invalid localized comparison.");return "("+this.expr(args[1].e)+" "+args[0].e.v+" "+this.expr(args[2].e)+")";}
        if(name==="luaAnd"||name==="luaOr"){
          noSpread();if(args.length!==2||args[1].e.k!=="fn"||!args[1].e.arrow||args[1].e.params.length||args[1].e.async||Array.isArray(args[1].e.body))this.error("Invalid localized short-circuit thunk.");
          return "("+this.expr(args[0].e)+" "+(name==="luaAnd"?"and":"or")+" "+this.expr(args[1].e.body)+")";
        }
        if(name==="luaTruthy"||name==="luaFirst"||name==="luaNeg"||name==="luaLength"){
          noSpread();if(args.length!==1)this.error("Wrong argument count for "+name);
          const v=this.expr(args[0].e);
          return name==="luaTruthy"?"(not not ("+v+"))":name==="luaFirst"?"("+v+")":name==="luaNeg"?"(-("+v+"))":"#("+v+")";
        }
        if(name==="luaArray"){noSpread();if(args.length!==1||args[0].e.k!=="arr")this.error("Invalid explicit Lua array.");return this.expr(args[0].e);}
        if(name==="luaTable"){
          noSpread();if(args.length!==1||args[0].e.k!=="arr")this.error("Invalid explicit Lua table.");
          const entries=args[0].e.items.map(a=>{
            if(a.spread||a.hueco||a.e.k!=="arr"||a.e.items.length!==2||a.e.items.some(x=>x.spread||x.hueco))this.error("Invalid explicit Lua table entry.");
            const [k,v]=a.e.items.map(x=>x.e);
            return k.k==="str"&&ident.test(k.v)&&!keywords.has(k.v)?k.v+" = "+this.expr(v):"["+this.expr(k)+"] = "+this.expr(v);
          });
          return "{ "+entries.join(", ")+" }";
        }
        if(name==="luaGet"){noSpread();if(args.length!==2)this.error("Invalid table/DOM getter.");return this.field(args[0].e,args[1].e);}
        if(name==="luaMethod"){
          if(args.length<2||args[0].spread||args[1].spread||args[1].e.k!=="str"||!methodNames.has(args[1].e.v)||keywords.has(args[1].e.v))this.error("Invalid explicit Lua method.");
          const key=args[2]?.e.k==="str"?args[2].e.v:null;
          if(args[1].e.v==="setAttribute"&&key!==null&&!/^(?:class|id|title|style|aria-[\w-]+|data-[\w-]+)$/.test(key))this.error("Attribute outside bounded readable profile.");
          if(args[1].e.v==="setAttribute"&&key==="style"&&args[3]?.e.k==="str"&&/url\s*\(|@import|expression\s*\(/i.test(args[3].e.v))this.error("External CSS outside readable profile.");
          if(args[1].e.v==="addEventListener"&&key!==null&&!["click","keydown","keyup","mousedown","mouseup","touchstart","touchend","touchcancel","blur","mouseleave"].includes(key))this.error("Event outside readable profile.");
          return this.prefixExpr(args[0].e)+":"+args[1].e.v+"("+this.args(args.slice(2)).join(", ")+")";
        }
        if(name==="luaGmatch"){noSpread();if(args.length!==2)this.error("Invalid gmatch");return this.prefixExpr(args[0].e)+":gmatch("+this.expr(args[1].e)+")";}
        if(builtins[name])return builtins[name]+"("+this.args(args).join(", ")+")";
        return this.name(name)+"("+this.args(args).join(", ")+")";
      }
      default:return this.error("JS expression outside structured game profile: "+e.k);
    }
  }
  targets(e:JExpr):string[]{
    if(e.k==="name"){if(!this.bound(e.name)||this.constants.has(e.name))this.error("Unbound or constant assignment: "+e.name);return [e.name];}
    if(e.k==="arr"){const names=e.items.map(a=>{if(a.spread||a.hueco||a.e.k!=="name"||!this.bound(a.e.name)||this.constants.has(a.e.name))this.error("Nonlocal or constant destructuring target.");return a.e.name;});if(new Set(names).size!==names.length)this.error("Repeated JS assignment targets need Fidelity.");return names;}
    return this.error("Assignment target outside structured game profile.");
  }
  stat(s:JStat){
    this.at(s.line);
    switch(s.k){
      case "decl":{
        if(s.kind==="var"||s.decls.length!==1)this.error("Only explicit single local declarations are reversible.");
        const d=s.decls[0];if(!d.init)this.error("Uninitialized JS declaration needs Fidelity.");
        if(d.id.k==="name"){
          const n=d.id.name;
          if(d.init.k==="fn"){this.bind(n,s.kind==="const");this.put("local "+this.fn(d.init,n));return;}
          const value=this.expr(d.init);this.bind(n,s.kind==="const");this.put("local "+n+" = "+value);return;
        }
        if(d.id.k==="arr"&&d.init.k==="arr"&&d.id.items.every(p=>p?.k==="name")){
          const names=d.id.items.map(p=>(p as Extract<JPat,{k:"name"}>).name),values=this.args(d.init.items);
          names.forEach(n=>this.bind(n,s.kind==="const"));this.put("local "+names.join(", ")+" = "+(values.length?values.join(", "):"nil"));return;
        }
        return this.error("Unsupported structured local pattern.");
      }
      case "expr":{
        const x=s.e;
        if(x.k==="assign"&&x.op==="="){const names=this.targets(x.target),values=x.value.k==="arr"&&x.target.k==="arr"?this.args(x.value.items):[this.expr(x.value)];this.put(names.join(", ")+" = "+(values.length?values.join(", "):"nil"));return;}
        if(x.k==="call"&&!x.optional&&x.callee.k==="name"&&x.callee.name==="luaSet"){if(x.args.length!==3||x.args.some(a=>a.spread))this.error("Invalid setter.");const lhs=this.field(x.args[0].e,x.args[1].e);this.put((lhs.startsWith("(")?";":"")+lhs+" = "+this.expr(x.args[2].e));return;}
        if(x.k==="call"){const call=this.expr(x);this.put((call.startsWith("(")?";":"")+call);return;}
        return this.error("JS statement outside explicit helper profile.");
      }
      case "if":{
        this.put("if "+this.expr(s.c)+" then");this.block(()=>this.body(s.then));
        if(s.alt){this.put("else");this.block(()=>this.body(s.alt!));}
        this.put("end");return;
      }
      case "while":this.put("while "+this.expr(s.c)+" do");this.block(()=>this.body(s.body));this.put("end");return;
      case "block":this.put("do");this.block(()=>s.body.forEach(x=>this.stat(x)));this.put("end");return;
      case "break":if(s.label)this.error("Labeled breaks need Fidelity.");this.put("break");return;
      case "return":{
        if(!s.value){this.put("return");return;}
        const x=this.unparen(s.value);
        if(x.k==="call"&&!x.optional&&x.callee.k==="name"&&x.callee.name==="luaMulti"){const args=this.args(x.args);this.put("return"+(args.length?" "+args.join(", "):""));return;}
        this.put("return "+this.expr(s.value));return;
      }
      case "forof":{
        const d=s.left,r=this.unparen(s.right);
        if(s.await||d.k!=="decl"||d.decls.length!==1||r.k!=="call"||r.optional||r.callee.k!=="name"||r.args.some(a=>a.spread))this.error("Invalid structured iterator.");
        const p=d.decls[0].id,name=r.callee.name,values=this.args(r.args);
        let names:string[],loop:string;
        if(name==="luaRange"&&p.k==="name"&&(values.length===2||values.length===3)){names=[p.name];loop="for "+p.name+" = "+values.join(", ")+" do";}
        else if(name==="luaIpairs"&&p.k==="arr"&&p.items.every(x=>x?.k==="name")&&values.length===1){names=p.items.map(x=>(x as Extract<JPat,{k:"name"}>).name);loop="for "+names.join(", ")+" in ipairs("+values[0]+") do";}
        else if(name==="luaGmatch"&&p.k==="name"&&values.length===2){names=[p.name];loop="for "+p.name+" in "+this.prefixExpr(r.args[0].e)+":gmatch("+values[1]+") do";}
        else return this.error("Iterator outside structured readable profile.");
        this.put(loop);this.block(()=>{names.forEach(n=>this.bind(n));this.body(s.body);});this.put("end");return;
      }
      case "empty":return;
      default:this.error("JS statement outside structured game profile: "+s.k);
    }
  }
  body(s:JStat){if(s.k==="block")s.body.forEach(x=>this.stat(x));else this.stat(s);}
  run(s:JStat[]){s.forEach(x=>this.stat(x));this.commentsThrough(Infinity);return this.lines.join("\n")+"\n";}
}
export function reverseGameJavascript(source:string):GameReadableResult{
  if(!isGameReadableSource(source))return {ok:false,code:null,message:"Localized game helper definitions no longer match; original preserved.",line:1};
  if(source.length>100000)return {ok:false,code:null,message:"Readable game source exceeds bounded reverse limit.",line:1};
  try{
    const body=source.slice(0,-suffix.length),comments:SourceComment[]=[];
    tokenizeJs(body,comments);
    return {ok:true,code:new Reverse(comments).run(parseJs(body).body),helpers:[]};
  }catch(e){return {ok:false,code:null,message:e instanceof Error?e.message:String(e),line:e instanceof ReverseRefusal?e.line:1};}
}
