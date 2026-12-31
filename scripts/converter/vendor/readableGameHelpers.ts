/** Explicit localized semantic helpers for the Aurora-readable game profile.
 * These are emitted as editable JavaScript only when that profile is needed.
 * They are not an interpreter, dynamic evaluator, H/J runtime, or host wrapper.
 * Lua numeric formatting follows the existing luaNum.ts algorithm.
 */
export const gameHelperStart="// Seis tonos · ayudas semánticas explícitas: tablas, enteros Lua, retornos, DOM y funciones estándar.\n";
export const gameHelperEnd="// Fin de ayudas semánticas\n";
export const gameHelpers=String.raw`
function luaSupportState(){
  if(!luaSupportState.state)luaSupportState.state={
    multiTag:Symbol("Lua multiple returns"),
    hostFields:new Set(["localStorage","innerWidth","innerHeight","width","height","textContent","id","className","value","tagName","key","code","button","repeat","type","preventDefault","x","y","left","right","top","bottom"]),
    hostMethods:new Set(["getElementById","getAttribute","setAttribute","getBoundingClientRect","addEventListener","preventDefault","getItem","setItem"]),
    eventNames:new Set(["click","keydown","keyup","mousedown","mouseup","touchstart","touchend","touchcancel","blur","mouseleave"]),
    listeners:0
  };
  return luaSupportState.state;
}
function luaTruthy(v) { return v !== null && v !== undefined && v !== false; }
function luaAnd(a, b) { return luaTruthy(a) ? b() : a; }
function luaOr(a, b) { return luaTruthy(a) ? a : b(); }
function luaMulti(...values) { return { [luaSupportState().multiTag]: values }; }
function luaResults(value) { return value && value[luaSupportState().multiTag] ? value[luaSupportState().multiTag] : value === undefined ? [] : [value]; }
function luaFirst(value) { return luaResults(value)[0] ?? null; }
function luaType(v) {
  if(v == null) return "nil";
  if(typeof v === "bigint" || typeof v === "number") return "number";
  if(v instanceof Map) return "table";
  if(typeof v === "object") return "userdata";
  return typeof v;
}
function luaToNumber(v) {
  if(typeof v === "number" || typeof v === "bigint") return v;
  if(typeof v !== "string") return null;
  const s=v.trim();
  if(/^[-+]?\d+$/.test(s)){
    const n=BigInt(s);return n<-(1n<<63n)||n>(1n<<63n)-1n?Number(n):n;
  }
  if(/^[-+]?0[xX][\da-fA-F]+$/.test(s)){
    const neg=s.startsWith("-"),n=BigInt(s.replace(/^[-+]/,""));return BigInt.asIntN(64,neg?-n:n);
  }
  if(/^[-+]?0[xX]/.test(s)){
    const sign=s.startsWith("-")?-1:1,m=/^0[xX]([0-9a-fA-F]*)(?:\.([0-9a-fA-F]*))?(?:[pP]([-+]?\d+))?$/.exec(s.replace(/^[-+]/,""));
    if(!m||!m[1]&&!m[2])return null;
    let frac=0;for(let i=0;i<(m[2]??"").length;i++)frac+=parseInt(m[2][i],16)/16**(i+1);
    return sign*((m[1]?parseInt(m[1],16):0)+frac)*2**(m[3]?parseInt(m[3],10):0);
  }
  if(!/^[-+]?(\d+\.\d*|\.\d+|\d+)([eE][-+]?\d+)?$/.test(s))return null;
  const n=Number(s);return Number.isNaN(n)?null:n;
}
function luaNumeric(v) { const n=luaToNumber(v);if(n===null)throw new TypeError("Lua numeric operand required");return n; }
function luaAdd(a,b) { a=luaNumeric(a);b=luaNumeric(b);return typeof a==="bigint"&&typeof b==="bigint"?BigInt.asIntN(64,a+b):Number(a)+Number(b); }
function luaSub(a,b) { a=luaNumeric(a);b=luaNumeric(b);return typeof a==="bigint"&&typeof b==="bigint"?BigInt.asIntN(64,a-b):Number(a)-Number(b); }
function luaMul(a,b) { a=luaNumeric(a);b=luaNumeric(b);return typeof a==="bigint"&&typeof b==="bigint"?BigInt.asIntN(64,a*b):Number(a)*Number(b); }
function luaDiv(a,b) { return Number(luaNumeric(a))/Number(luaNumeric(b)); }
function luaPow(a,b) { return Number(luaNumeric(a))**Number(luaNumeric(b)); }
function luaNeg(a) { a=luaNumeric(a);return typeof a==="bigint"?BigInt.asIntN(64,-a):-a; }
function luaMod(a,b) { a=luaNumeric(a);b=luaNumeric(b);
  if(typeof a==="bigint"&&typeof b==="bigint"){if(b===0n)throw new RangeError("Lua modulo by zero");const r=a%b;return r!==0n&&(r<0n)!==(b<0n)?r+b:r;}
  a=Number(a);b=Number(b);const r=a%b;return r!==0&&(r<0)!==(b<0)?r+b:r;
}
function luaEqual(a,b) {
  if(a==null||b==null)return a==null&&b==null;
  const n=x=>typeof x==="bigint"||typeof x==="number";
  return n(a)&&n(b)?a==b:a===b;
}
function luaCompare(op,a,b) {
  const n=x=>typeof x==="bigint"||typeof x==="number";
  if(!(n(a)&&n(b))&&!(typeof a==="string"&&typeof b==="string"&&/^[\x00-\x7f]*$/.test(a+b)))throw new TypeError("Lua ordered comparison requires numbers or ASCII strings");
  return op==="<"?a<b:op==="<="?a<=b:op===">"?a>b:a>=b;
}
function luaScaleRound(x,digits) {
  if(!Number.isFinite(x))return Number.isNaN(x)?"nan":x<0?"-inf":"inf";
  if(x===0){const z=digits>0?"0."+"0".repeat(digits):"0";return Object.is(x,-0)?"-"+z:z;}
  const view=new DataView(new ArrayBuffer(8));view.setFloat64(0,Math.abs(x));
  const bits=view.getBigUint64(0),exp=Number((bits>>52n)&0x7ffn);
  let m=bits&((1n<<52n)-1n),e=exp===0?-1074:exp-1075;
  if(exp!==0)m|=1n<<52n;
  let num=m,den=1n;
  if(e>=0)num<<=BigInt(e);else den<<=BigInt(-e);
  if(digits>=0)num*=10n**BigInt(digits);else den*=10n**BigInt(-digits);
  let q=num/den;const twice=(num%den)*2n;
  if(twice>den||(twice===den&&q%2n===1n))q+=1n;
  let s=String(q);
  if(digits>0){s=s.padStart(digits+1,"0");s=s.slice(0,-digits)+"."+s.slice(-digits);}
  return (x<0?"-":"")+s;
}
function luaTrimZeros(s){ return s.includes(".")?s.replace(/0+$/,"").replace(/\.$/,""):s; }
function luaText(v){
  if(v==null)return "nil";
  if(typeof v==="bigint"||typeof v==="boolean"||typeof v==="string")return String(v);
  if(typeof v!=="number")throw new TypeError("Cannot stringify a dynamic Lua object in this readable profile");
  if(Number.isNaN(v))return "nan";if(v===Infinity)return "inf";if(v===-Infinity)return "-inf";
  const sign=v<0||Object.is(v,-0)?"-":"",raw=Math.abs(v).toExponential(13),split=raw.indexOf("e");
  const mant=luaTrimZeros(raw.slice(0,split)),expo=Number(raw.slice(split+1));
  let s=expo<-4||expo>=14?mant+"e"+(expo<0?"-":"+")+String(Math.abs(expo)).padStart(2,"0"):luaTrimZeros(luaScaleRound(Math.abs(v),Math.max(0,13-expo)));
  if(!/[.e]/.test(s))s+=".0";return sign+s;
}
function luaConcat(a,b){if(!["number","bigint","string"].includes(typeof a)||!["number","bigint","string"].includes(typeof b))throw new TypeError("Lua concatenation requires string/number");return luaText(a)+luaText(b);}
function luaPrint(...a){ console.log(a.map(luaText).join("\t")); }
function luaFormat(pattern,value){
  const m=/^%\.(\d)f$/.exec(pattern);
  if(!m||Number(m[1])>4)throw new RangeError("Unsupported Lua format in this readable profile");
  return luaScaleRound(Number(luaNumeric(value)),Number(m[1]));
}
function luaKey(k){if(k==null||typeof k==="number"&&Number.isNaN(k))throw new TypeError("Invalid Lua table key");if(typeof k==="number"&&Number.isInteger(k)){const i=BigInt(k);if(i>=-(1n<<63n)&&i<=(1n<<63n)-1n)return i;}return k;}
function luaArray(values){const t=new Map();for(let i=0;i<values.length;i++)luaSet(t,BigInt(i+1),values[i]);return t;}
function luaTable(entries){const t=new Map();for(const [k,v] of entries)luaSet(t,k,v);return t;}
function luaHostValue(value){if(typeof value==="number"&&Number.isSafeInteger(value))return BigInt(value);return value??null;}
function luaGet(o,k){
  if(o instanceof Map)return k==null||typeof k==="number"&&Number.isNaN(k)?null:o.get(luaKey(k))??null;
  if(o==null)throw new TypeError("Attempt to index nil");
  if(typeof k!=="string"||!luaSupportState().hostFields.has(k))throw new TypeError("Host property not in Aurora readable profile: "+String(k));
  return luaHostValue(o[k]);
}
function luaSet(o,k,v){
  if(o instanceof Map){k=luaKey(k);if(v==null)o.delete(k);else o.set(k,v);return;}
  if(o==null||typeof k!=="string"||!["textContent","id","className","value"].includes(k))throw new TypeError("Host property not editable in Aurora readable profile: "+String(k));
  o[k]=v==null?"":luaText(v);
}
function luaLength(t){
  if(typeof t==="string"){let bytes=0;for(const c of t){const n=c.codePointAt(0);bytes+=n<128?1:n<2048?2:n<65536?3:4;}return BigInt(bytes);}
  if(!(t instanceof Map))throw new TypeError("Lua length requires table or string");
  let n=0n;while(t.has(n+1n)){n++;if(n>100000n)throw new RangeError("Lua table sequence too long");}return n;
}
function* luaIpairs(t){for(let i=1n;;i++){const v=luaGet(t,i);if(v==null)return;yield [i,v];if(i>=100000n)throw new RangeError("Lua sequence limit");}}
function* luaRange(a,b,s=1n){
  a=luaNumeric(a);b=luaNumeric(b);s=luaNumeric(s);if(s===0n||s===0)throw new RangeError("Lua for step is zero");
  const integer=typeof a==="bigint"&&typeof b==="bigint"&&typeof s==="bigint";
  if(!integer){a=Number(a);b=Number(b);s=Number(s);}
  let count=0;for(let i=a;s>0?i<=b:i>=b;i+=s){if(++count>100000)throw new RangeError("Lua loop budget");yield i;if(integer&&(i+s<-(1n<<63n)||i+s>(1n<<63n)-1n))break;}
}
function luaTableConcat(t,sep=""){const a=[];for(const [,v] of luaIpairs(t)){if(!["string","bigint","number"].includes(typeof v))throw new TypeError("Lua table.concat value");a.push(luaText(v));}return a.join(sep);}
function luaPcall(f,...args){try{return luaMulti(true,...luaResults(f(...args)));}catch(e){return luaMulti(false,String(e?.message??e));}}
function luaFloor(n){n=luaNumeric(n);return typeof n==="bigint"?n:luaIntegralResult(Math.floor(n));}
function luaCeil(n){n=luaNumeric(n);return typeof n==="bigint"?n:luaIntegralResult(Math.ceil(n));}
function luaIntegralResult(n){if(Number.isFinite(n)&&Number.isInteger(n)){const i=BigInt(n);if(i>=-(1n<<63n)&&i<=(1n<<63n)-1n)return i;}return n;}
function luaMax(a,...r){for(const b of r)if(luaCompare(">",b,a))a=b;return a;}
function luaMin(a,...r){for(const b of r)if(luaCompare("<",b,a))a=b;return a;}
function luaAbs(n){n=luaNumeric(n);return typeof n==="bigint"?(n<0n?BigInt.asIntN(64,-n):n):Math.abs(n);}
function luaSin(n){return Math.sin(Number(luaNumeric(n)));}
function luaCos(n){return Math.cos(Number(luaNumeric(n)));}
// Lua and JS use independent per-guest random seeds. Preserve documented
// range/distribution; the unseeded sequence itself is not a portable value.
function luaRandom(a,b){if(a===undefined)return Math.random();if(b===undefined){b=a;a=1n;}
  if(typeof a!=="bigint"||typeof b!=="bigint"||b<a||b-a>9007199254740990n)throw new RangeError("Lua random interval unsupported");
  const span=Number(b-a+1n),limit=2**53-(2**53)%span;let value;do{value=Math.floor(Math.random()*2**53);}while(value>=limit);return a+BigInt(value%span);
}
function luaPattern(s,p){
  if(p==="^[%d,]+$")return /^[0-9,]+$/.test(s)?s:null;
  if(p==="^(%d+)$")return /^[0-9]+$/.test(s)?s:null;
  throw new Error("Pattern outside readable game profile: "+p);
}
function luaGmatch(s,p){if(p!=="%d+")throw new Error("Pattern outside readable game profile: "+p);return String(s).match(/\d+/g)??[];}
function luaMethod(o,k,...args){
  if(o==null)throw new TypeError("Attempt to call method on nil");
  if(o instanceof Map){const f=luaGet(o,k);if(typeof f!=="function")throw new TypeError("Lua method not callable");return f(o,...args);}
  if(typeof o==="string"){if(k==="match")return luaPattern(o,args[0]);if(k==="gmatch")return luaGmatch(o,args[0]);throw new Error("String method outside readable game profile");}
  if(!luaSupportState().hostMethods.has(k)||typeof o[k]!=="function")throw new TypeError("Host method outside Aurora readable profile: "+k);
  if(k==="addEventListener"){
    if(!luaSupportState().eventNames.has(args[0])||typeof args[1]!=="function"||args.length!==2||++luaSupportState().listeners>512)throw new Error("Event outside bounded readable profile");
    o.addEventListener(args[0],e=>args[1](e??null));return;
  }
  if(k==="setAttribute"){
    const key=String(args[0]);if(!/^(?:class|id|title|style|aria-[\w-]+|data-[\w-]+)$/.test(key))throw new Error("Attribute outside readable profile");
    const v=luaText(args[1]);if(key==="style"&&/url\s*\(|@import|expression\s*\(/i.test(v))throw new Error("External CSS not in readable profile");o.setAttribute(key,v);return;
  }
  if(k==="getAttribute"||k==="getElementById"||k==="getItem")return luaHostValue(o[k](luaText(args[0])));
  if(k==="setItem"){o.setItem(luaText(args[0]),luaText(args[1]));return;}
  return luaHostValue(o[k](...args));
}
function luaSetTimeout(f,ms,...args){return BigInt(setTimeout(()=>f(...args),Number(luaNumeric(ms))));}
function luaSetInterval(f,ms,...args){return BigInt(setInterval(()=>f(...args),Number(luaNumeric(ms))));}
function luaClearTimeout(id){clearTimeout(Number(id));}
function luaClearInterval(id){clearInterval(Number(id));}
`;
