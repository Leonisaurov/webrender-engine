// Browser-side compilation only; no dynamic eval or page execution.
import {transpile} from './vendor/emit.ts';
import {parse, type Expr, type Stat} from './vendor/parser.ts';
import {parseJs, type JProgram} from './vendor/jsParser.ts';
import {traducir} from './vendor/jsToLua.ts';
import {GLOBALES_JS, marcarAmbitos} from './vendor/jsScopes.ts';

export type Language='lua'|'javascript';
export const SOURCE_LIMIT=32000, RESULT_LIMIT=100000;
const domMethods=new Set(['getElementById','querySelector','setAttribute','getAttribute','addEventListener']);
const domProps=new Set(['textContent','id','className','value']);
const docMethods=new Set(['getElementById','querySelector']);
const attrPattern=/^(?:id|class|title|data-[\w-]+|aria-[\w-]+)$/i;
const unsupported=new Set(['fetch','XMLHttpRequest','WebSocket','setTimeout','setInterval','clearTimeout','clearInterval','requestAnimationFrame','cancelAnimationFrame','document.createElement','canvas','getContext','eval','Function','globalThis','window','navigator','location','localStorage','sessionStorage','require','load','loadfile','dofile','os','io','debug','package','coroutine','task','web','_G','_ENV','Promise']);
const luaGlobals=new Set(['document','print','tostring','tonumber','type','assert','error','math','string','table','utf8','pairs','ipairs','next','select']);
const jsGlobals=new Set(['document','console','Math','JSON','Object','Array','String','Number','Boolean','Map','Set','Error','TypeError','RangeError','ReferenceError','parseInt','parseFloat','isNaN','isFinite','Infinity','NaN']);
class ConversionError extends Error {
  constructor(message:string,line=0){super(message+(line?' (línea '+line+')':''));this.name='ConversionError';}
}
function fail(message:string,line=0):never{throw new ConversionError(message,line);}
function literalLua(e:Expr|undefined){return e?.k==='string'?e.v:null;}
function validateEvent(method:string,args:any[],line:number,lua:boolean){
  if(method==='addEventListener'){
    const name=lua?literalLua(args[0]):args[0]?.k==='str'?args[0].v:null;
    const fn=args[1];
    if(args.length!==2||name!=='click'||fn?.k!==(lua?'func':'fn')||fn.params.length||(!lua&&(fn.async||fn.generator||fn.usaThis||fn.usaArguments))||(lua&&fn.vararg))
      fail('Solo se convierte addEventListener("click", función sin parámetros), sin opciones',line);
  }
  if(method==='getAttribute'||method==='setAttribute'){
    const attr=lua?literalLua(args[0]):args[0]?.k==='str'?args[0].v:null;
    if(typeof attr!=='string'||!attrPattern.test(attr))fail('Atributos convertibles: id, class, title, data-* y aria-*',line);
    if(args.length!==(method==='setAttribute'?2:1))fail('Número incorrecto de argumentos DOM',line);
  }
  if(docMethods.has(method)&&args.length!==1)fail('La consulta DOM requiere un único argumento',line);
}

// Conservative lexical scope checker for Lua. No dynamic imports, global writes,
// host capability names, or non-profile language constructions.
function checkLua(ast:Stat[]){
  type Kind='document'|'element'|'other';
  const stack:Map<string,Kind>[]=[new Map([['document','document']])];
  const lookup=(name:string):Kind|undefined=>{
    for(let i=stack.length-1;i>=0;i--){const v=stack[i].get(name);if(v)return v;}
    return luaGlobals.has(name)?'other':undefined;
  };
  const scope=<T>(fn:()=>T)=>{stack.push(new Map());try{return fn();}finally{stack.pop();}};
  const declare=(name:string,kind:Kind,line:number)=>{
    if(name==='document'||unsupported.has(name))fail('Nombre reservado en el perfil: '+name,line);
    stack[stack.length-1].set(name,kind);
  };
  const expr=(e:Expr,line=0):Kind=>{
    switch(e.k){
      case 'var':{const k=lookup(e.name);if(!k)fail('Global Lua no convertible: '+e.name,line);return k;}
      case 'number':case 'string':case 'nil':case 'true':case 'false':return 'other';
      case 'paren':return expr(e.e,line);
      case 'un':expr(e.e,line);return 'other';
      case 'bin':case 'and':case 'or':expr(e.l,line);expr(e.r,line);return 'other';
      case 'table':for(const v of e.items){if(v.key)expr(v.key,line);if(expr(v.value,line)!=='other')fail('No se guardan nodos DOM en tablas en este perfil',line);}return 'other';
      case 'index':{
        const k=expr(e.obj,line),key=literalLua(e.key);expr(e.key,line);
        if(k==='document'||k==='element'&&(!key||!domProps.has(key)))fail('Propiedad DOM fuera del perfil: '+(key||'dinámica'),line);
        return 'other';
      }
      case 'method':{
        const k=expr(e.obj,line);
        if(k==='document'||k==='element'){
          if(k==='document'&&!docMethods.has(e.name)||k==='element'&&(!domMethods.has(e.name)||docMethods.has(e.name)))
            fail('Método DOM no convertible: '+e.name,line);
          validateEvent(e.name,e.args,line,true);
        }else if(unsupported.has(e.name)||domMethods.has(e.name))fail('Receptor DOM no reconocido para '+e.name,line);
        e.args.forEach(a=>expr(a,line));
        return k==='document'?'element':'other';
      }
      case 'call':{
        if(expr(e.fn,line)!=='other')fail('No se puede llamar a un nodo DOM',line);
        e.args.forEach(a=>{if(expr(a,line)!=='other')fail('No se pasan nodos DOM a funciones en este perfil',line);});
        return 'other';
      }
      case 'func':
        if(e.vararg)fail('Varargs no incluidos en este perfil',e.line);
        scope(()=>{e.params.forEach(n=>declare(n,'other',e.line));block(e.body,false);});return 'other';
      default:fail('Expresión Lua fuera del perfil: '+e.k,line);
    }
  };
  const block=(body:Stat[],own=true)=>{
    const run=()=>{for(const s of body){
      const line='line'in s?s.line:0;
      switch(s.k){
        case 'local':{
          // Lua recursive local functions are recognized by the upstream parser/emitter.
          if(s.names.length===1&&s.exprs[0]?.k==='func')declare(s.names[0],'other',line);
          const vals=s.exprs.map(e=>expr(e,line));
          if(s.attribs.some(a=>a==='close'))fail('Variables <close> no incluidas en el perfil',line);
          s.names.forEach((n,i)=>declare(n,vals[i]??'other',line));break;
        }
        case 'assign':
          s.exprs.forEach(e=>{if(expr(e,line)!=='other')fail('Reasignación de nodos DOM no incluida en el perfil',line);});
          s.targets.forEach(t=>{
            if(t.k==='var'&&(lookup(t.name)!=='other'||!stack.some(s=>s.has(t.name))))fail('Escritura global o de nodo no incluida: '+t.name,line);
            if(t.k==='index')expr(t,line);
          });break;
        case 'call':expr(s.e,line);break;
        case 'do':block(s.body);break;
        case 'while':expr(s.cond,line);block(s.body);break;
        case 'repeat':scope(()=>{block(s.body,false);expr(s.cond,line);});break;
        case 'if':s.branches.forEach(b=>{expr(b.cond,line);block(b.body);});if(s.orelse)block(s.orelse);break;
        case 'fornum':expr(s.from,line);expr(s.to,line);if(s.step)expr(s.step,line);scope(()=>{declare(s.name,'other',line);block(s.body,false);});break;
        case 'forin':s.exprs.forEach(e=>expr(e,line));scope(()=>{s.names.forEach(n=>declare(n,'other',line));block(s.body,false);});break;
        case 'return':s.exprs.forEach(e=>{if(expr(e,line)!=='other')fail('No se devuelven nodos DOM en el perfil',line);});break;
        case 'break':break;
        default:fail('Sentencia Lua no incluida en el perfil: '+s.k,line);
      }
    }};
    if(own)scope(run);else run();
  };
  block(ast);
}

// JS AST preflight, plus lexically valid names from the actual upstream scope
// analyzer. DOM aliases are intentionally limited to direct initializers.
function checkJs(program:JProgram){
  const declared=new Set<string>(),dom=new Set<string>();
  const scan=(x:any,visit:(v:any)=>void)=>{
    if(!x||typeof x!=='object')return;
    if(Array.isArray(x)){x.forEach(v=>scan(v,visit));return;}
    visit(x);
    for(const [k,v] of Object.entries(x)){if(k!=='src'&&k!=='fuente')scan(v,visit);}
  };
  const domExpr=(e:any):boolean=>!!e&&(
    e.k==='name'&&(e.name==='document'||dom.has(e.name))||
    e.k==='call'&&e.callee?.k==='member'&&e.callee.obj?.k==='name'&&e.callee.obj.name==='document'&&docMethods.has(e.callee.prop?.v)
  );
  scan(program,x=>{
    if(x.k==='decl'){
      for(const d of x.decls){
        if(d.id.k!=='name')fail('Desestructuración no incluida en el perfil',x.line);
        const n=d.id.name;if(n==='document'||unsupported.has(n))fail('Nombre reservado en el perfil: '+n,x.line);
        declared.add(n);if(domExpr(d.init)&&d.init.k==='call')dom.add(n);
      }
    }
    if(x.k==='fn'){
      const f=x.fn||x;
      if(f.name){if(unsupported.has(f.name))fail('Nombre reservado en el perfil: '+f.name,f.line);declared.add(f.name);}
      if(f.params?.some((p:any)=>p.k!=='name'))fail('Parámetros complejos no incluidos en el perfil',f.line);
      for(const p of f.params||[]){if(p.name==='document'||unsupported.has(p.name))fail('Nombre reservado en el perfil: '+p.name,f.line);declared.add(p.name);}
    }
  });
  const allowed=new Set(['decl','expr','block','if','while','dowhile','for','forof','forin','return','break','continue','fn','empty','name','num','str','tmpl','bool','arr','obj','member','call','un','bin','logic','cond','assign','upd','seq','paren']);
  scan(program,x=>{
    if(!x.k)return;
    if(!allowed.has(x.k))fail('Construcción JavaScript fuera del perfil: '+x.k,x.line);
    if(x.k==='name'&&unsupported.has(x.name))fail('API JavaScript no convertible: '+x.name,x.line);
    if(x.k==='name'&&!declared.has(x.name)&&!jsGlobals.has(x.name))fail('Global JavaScript no convertible: '+x.name,x.line);
    if(x.k==='fn'&&(x.async||x.generator||x.usaThis||x.usaArguments))fail('Funciones async, generadores, this o arguments no incluidos',x.line);
    if(x.k==='str'&&/[\uD800-\uDFFF]/.test(x.v))fail('Cadenas UTF-16 con sustitutos fuera del perfil',x.line);
    if(x.k==='tmpl'&&x.parts?.some((p:any)=>typeof p.s==='string'&&/[\uD800-\uDFFF]/.test(p.s)))fail('Plantillas UTF-16 con sustitutos fuera del perfil',x.line);
    if(x.k==='member'&&domExpr(x.obj)){
      const key=x.prop?.v;
      if(x.computed||x.optional||typeof key!=='string')fail('Acceso DOM dinámico u opcional fuera del perfil',x.line);
      const isDoc=x.obj.k==='name'&&x.obj.name==='document';
      if(isDoc?!docMethods.has(key):!(domMethods.has(key)&&!docMethods.has(key)||domProps.has(key)))fail('Propiedad DOM no convertible: '+key,x.line);
    }
    if(x.k==='call'&&x.callee?.k==='member'&&domMethods.has(x.callee.prop?.v)){
      if(!domExpr(x.callee.obj)||x.optional||x.args.some((a:any)=>a.spread))fail('Llamada DOM no reconocida o con argumentos dinámicos',x.line);
      validateEvent(x.callee.prop.v,x.args.map((a:any)=>a.e),x.line,false);
    }
    if(x.k==='assign'||x.k==='upd'){
      const target=x.k==='assign'?x.target:x.e;
      if(target?.k==='name'&&(!declared.has(target.name)||dom.has(target.name)))fail('Reasignación global o de nodo DOM no incluida: '+target.name,x.line);
      if(target?.k==='member'&&domExpr(target.obj)&&(!domProps.has(target.prop?.v)||target.obj?.name==='document'))fail('Propiedad DOM no editable',x.line);
    }
    if(x.k==='new'||x.k==='this'||x.k==='super')fail('Construcción JavaScript no incluida',x.line);
  });
  // A Worker owns this one conversion, so the restricted global set cannot leak
  // to a different document or the original transpiler. Restore nevertheless.
  const saved=[...GLOBALES_JS];
  try{
    GLOBALES_JS.clear();for(const name of jsGlobals)GLOBALES_JS.add(name);
    const marks=marcarAmbitos(program.body);
    for(const [node,mark] of marks){
      if(mark==='noDeclerada')fail('Global JavaScript no convertible: '+(node as any).name,(node as any).line);
    }
    return traducir(program).lua;
  }finally{GLOBALES_JS.clear();saved.forEach(n=>GLOBALES_JS.add(n));}
}
export function convert(source:string,from:Language):{code:string,language:Language,runtime:string}{
  if(typeof source!=='string'||!source.trim())fail('Escribe código antes de convertir.');
  if(source.length>SOURCE_LIMIT)fail('La conversión experimental admite hasta 32.000 caracteres de código.');
  if(/<\/script\b/i.test(source))fail('No se admiten etiquetas de cierre de script dentro del editor.');
  let code:string,language:Language,runtime:string;
  if(from==='lua'){
    checkLua(parse(source));
    const output=transpile(source,{chunkName:'=conversion-lua',dynamicCompile:false});
    const signature='export function main(';
    if(!output.includes(signature))fail('Contrato de salida del traductor desconocido.');
    code='// Generado por Seis tonos · necesita el runtime LuaHost de Aurora.\n(()=>{\n'+output.replace(signature,'function main(')+'\n__AuroraConvertedLuaRun(main);\n})();\n';
    language='javascript';runtime='seis-lua-js-v1';
  }else if(from==='javascript'){
    code='-- Generado por Seis tonos · necesita el prelude J de Aurora.\n'+checkJs(parseJs(source));
    language='lua';runtime='seis-js-lua-v1';
  }else fail('Lenguaje no admitido.');
  if(code.length>RESULT_LIMIT||/<\/script\b/i.test(code))fail('La salida no cabe en un script seguro de la vista.');
  return {code,language,runtime};
}
