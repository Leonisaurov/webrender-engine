// Reviewed registry: deliberately restricted positive classic Test262 and
// single-window WPT, not full YAML or all upstream host hooks.
import {reviewedWindowCase} from './wpt-window-policy.mjs';
const invariant=(ok,msg)=>{if(!ok)throw Error(msg)};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function validPath(path){
 return typeof path==='string'&&/^[A-Za-z0-9_./-]+$/.test(path)&&!path.split('/').some(x=>!x||x==='.'||x==='..');
}
export function classicMetadata(text){
 const match=/\/\*---\r?\n([\s\S]*?)\r?\n---\*\//.exec(text);
 invariant(match,'missing Test262 front matter');
 const md=match[1],fields=new Map();
 let current;
 for(const line of md.split(/\r?\n/)){
  if(!line.trim()||/^\s*#/.test(line))continue;
  const field=/^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
  if(field){invariant(!fields.has(field[1]),'duplicate metadata '+field[1]);current=field[1];fields.set(current,[field[2]]);}
  else {invariant(current&&/^\s+/.test(line),'unsupported metadata syntax');fields.get(current).push(line);}
 }
 const allowed=new Set(['esid','es5id','es6id','description','info','author','flags','features','includes']);
 for(const key of fields.keys())invariant(allowed.has(key),'unsupported Test262 metadata '+key);
 function list(key){
  if(!fields.has(key))return [];
  const lines=fields.get(key),first=lines[0].trim();let values;
  if(/^\[.*\]$/.test(first)&&lines.length===1)values=first.slice(1,-1).split(',').map(v=>v.trim()).filter(Boolean);
  else if(first===''&&lines.length>1)values=lines.slice(1).map(line=>{const m=/^\s+-\s+([\w.$-]+)\s*$/.exec(line);invariant(m,'unsupported list '+key);return m[1]});
  else throw Error('unsupported list '+key);
  invariant(values.every(v=>/^[\w.$-]+$/.test(v))&&new Set(values).size===values.length,'invalid list '+key);
  return values;
 }
 const flags=list('flags'),features=list('features'),includes=list('includes');
 invariant(flags.every(f=>['onlyStrict','noStrict','async'].includes(f))&&!(flags.includes('onlyStrict')&&flags.includes('noStrict')),'unsupported Test262 flags '+flags.join(','));
 invariant(includes.every(p=>/^[\w.-]+\.js$/.test(p)),'unsupported include path');
 invariant(!/\$262\b/.test(text.slice(match.index+match[0].length)),'host hooks require separate review');
 return {flags,features,includes};
}
export function reviewedRegistryCases(registry,source,revisions){
 invariant(registry?.schema===1&&Array.isArray(registry.cases),'invalid reviewed registry');
 const ids=new Set(),out=[];
 for(const row of registry.cases){
  const {suite,path,blob,module,approved}=row;
  invariant(approved===true&&['test262','wpt'].includes(suite)&&validPath(path)&&/^[a-f0-9]{40}$/.test(blob)&&typeof module==='string'&&module,'invalid registry approval '+path);
  const key=suite+'/'+path;invariant(!ids.has(key),'duplicate registry case '+key);ids.add(key);
  const checked=(p,b)=>{
   const s=source(suite,p);invariant(s.entry.blob===b&&s.entry.revision===revisions[suite],'registry source differs from review '+p);return s;
  };
  const s=checked(path,blob);
  if(suite==='wpt'){
   invariant(Array.isArray(row.dependencies)&&row.dependencies.length===0,'WPT registry extra dependencies not implemented');
   out.push(reviewedWindowCase(['wpt-reviewed-'+path.replaceAll('/','-'),path,row.expectedSubtests,module],s));continue;
  }
  invariant(path.startsWith('test/')&&path.endsWith('.js')&&!path.endsWith('_FIXTURE.js'),'invalid Test262 test path');
  const meta=classicMetadata(s.text);
  for(const k of ['flags','features','includes'])invariant(same(row[k],meta[k]),'registry metadata mismatch '+path+' '+k);
  invariant(Array.isArray(row.dependencies)&&same(row.dependencies.map(d=>d.path),meta.includes.map(p=>'harness/'+p)),'registry dependencies mismatch '+path);
  const extra=row.dependencies.map(d=>checked(d.path,d.blob).text);
  const harness=['harness/sta.js','harness/assert.js'].map(p=>source(suite,p).text);
  const async=meta.flags.includes('async');
  if(async)extra.push(source(suite,'harness/doneprintHandle.js').text);
  const variants=meta.flags.includes('onlyStrict')?[true]:meta.flags.includes('noStrict')?[false]:[false,true];
  for(const strict of variants)out.push({id:'test262-reviewed-'+path.slice(5,-3).replaceAll('/','-')+'-'+(strict?'strict':'sloppy'),spec:'Test262',module,suite,kind:'test262',html:'<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>',strict,source:s.entry,code:s.text,harness:[...harness,...extra],async,negative:null,features:meta.features});
 }
 invariant(new Set(out.map(c=>c.id)).size===out.length,'registry case ID collision');
 return out;
}
