import {parseJs,type JProgram} from './vendor/jsParser.ts';
import {GLOBALES_JS,marcarAmbitos} from './vendor/jsScopes.ts';
import {traducir} from './vendor/jsToLua.ts';
import type {JsBundleEntry} from './media-bundle.ts';
import {packAudioFixture,audioFixturePrelude,AUDIO_FIXTURE_MAX} from './audio-fixture-pack.ts';
const decoder="function fromB64(s){var chars='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/',a=new Uint8Array(Math.floor(s.length*3/4)),n=0,v=0,bits=0;for(var i=0;i<s.length;i++){if(s[i]==='=')break;v=(v<<6)|chars.indexOf(s[i]);bits+=6;if(bits>=8){bits-=8;a[n++]=(v>>bits)&255}}return a.slice(0,n).buffer}";
const metadata=new Set(['line','raw','src','fuente','pos','end']);
const normalized=(x:any):any=>Array.isArray(x)?x.map(normalized):x&&typeof x==='object'?Object.fromEntries(Object.entries(x).filter(([k])=>!metadata.has(k)).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,normalized(v)])):x;
function walk(x:any,fn:(x:any,parent:any,key:string)=>void,parent:any=null,key=''){if(!x||typeof x!=='object')return;if(Array.isArray(x)){x.forEach(v=>walk(v,fn,parent,key));return;}fn(x,parent,key);for(const[k,v]of Object.entries(x))if(!metadata.has(k))walk(v,fn,x,k);}
const globals=new Set('document Array String Number Boolean Math JSON Error TypeError RangeError Promise AudioContext OfflineAudioContext AudioBuffer AudioNode AudioParam OscillatorNode GainNode AudioBufferSourceNode AnalyserNode AudioDestinationNode Float32Array Uint8Array ArrayBuffer undefined NaN Infinity'.split(' '));
const reserved=new Set(['__AuroraAudioFixture','__AuroraDecodeAudioFixture','__AuroraAudioRms','__AuroraAudioCrossings','__AuroraAudioCopyError','__AuroraAudioPeak','audioFixture']);
const keys=new Set('length sqrt floor indexOf buffer slice createOscillator createGain type value frequency setValueAtTime linearRampToValueAtTime exponentialRampToValueAtTime gain connect destination context addEventListener removeEventListener renderedBuffer start stop startRendering getChannelData copyFromChannel sampleRate numberOfChannels from max min map abs state createBufferSource createBuffer fill copyToChannel name decodeAudioData duration quota push createAnalyser fftSize smoothingTimeConstant resume suspend close disconnect textContent getElementById frequencyBinCount getByteFrequencyData getFloatTimeDomainData currentTime catch message then once'.split(' '));
const nodes=new Set('decl name str call member null arr bool num fn def expr assign un new bin return cond seqTag if block obj paren for upd logic try empty break continue throw'.split(' '));
const expected=JSON.stringify(normalized(parseJs(decoder).body[0]));
const rmsSource='function rms(a,start=0,end=a.length){var sum=0;for(var i=start;i<end;i++)sum+=a[i]*a[i];return Math.sqrt(sum/(end-start))}';
const crossingsSource='function crossings(a,start,end){var n=0;for(var i=start+1;i<end;i++)if(a[i-1]<0&&a[i]>=0)n++;return n}';
const exactFastLoops=new Map<string,{source:string;helper:string;ast:string}>();
for(const [name,source,helper] of [['rms',rmsSource,'__AuroraAudioRms'],['crossings',crossingsSource,'__AuroraAudioCrossings']] as const)exactFastLoops.set(name,{source,helper,ast:JSON.stringify(normalized(parseJs(source).body[0]))});
function fail(message:string,line=0):never{throw new Error('Perfil Web Audio: '+message+(line?' (línea '+line+')':''));}
export function convertAudioBundle(entries:JsBundleEntry[]){
  if(!Array.isArray(entries)||entries.length!==2||entries[0]?.kind!=='js-external'||entries[0].path!=='audio-fixture.js'||entries[1]?.kind!=='js-inline'||entries[1].path!==undefined||typeof entries[0].source!=='string'||entries[0].source.length>AUDIO_FIXTURE_MAX+64||typeof entries[1].source!=='string'||!entries[1].source.trim()||entries[1].source.length>48000||/<\/script\b/i.test(entries[1].source))fail('fixture literal local y script inline requeridos en orden original.');
  const fixture=entries[0].source.match(/^\s*var\s+audioFixture\s*=\s*"([A-Za-z0-9+/]*={0,2})"\s*;\s*$/)?.[1];
  if(!fixture||fixture.length> AUDIO_FIXTURE_MAX)fail('fixture audio debe ser solo declaración Base64 literal.');
  const program=parseJs(entries[1].source);
  const matches=program.body.filter((x:any)=>x.k==='fn'&&x.name==='fromB64');
  if(matches.length!==1||JSON.stringify(normalized(matches[0]))!==expected)fail('no se pudo demostrar el decodificador Base64 original; no se cambia la fuente.');
  const declared=new Set<string>();let fixtureUses=0;
  for(const stmt of program.body){if(stmt===matches[0])continue;walk(stmt,(x,parent,key)=>{
    if(!x.k)return;
    if(!nodes.has(x.k)||x.k==='seqTag'&&x.tag!=='await')fail('construcción fuera del perfil '+(x.tag||x.k),x.line);
    if(x.k==='decl')for(const d of x.decls){if(d.id?.k!=='name'||globals.has(d.id.name)||reserved.has(d.id.name)||d.id.name==='fromB64')fail('declaración no admitida.',x.line);declared.add(d.id.name);}
    if(x.k==='fn'){
      if(x.generator||x.usaThis||x.usaArguments||x.name&&(globals.has(x.name)||reserved.has(x.name)||x.name==='fromB64'))fail('función fuera del perfil.',x.line);
      for(const p of x.params??[]){const id=p.k==='def'?p.pat:p;if(id?.k!=='name'||globals.has(id.name)||reserved.has(id.name)||id.name==='fromB64')fail('parámetro fuera del perfil.',x.line);}
    }
    if(x.k==='name'&&x.name.startsWith('__Aurora'))fail('nombre reservado.',x.line);
    if(x.k==='name'&&['Math','Array','String','Number','Boolean','JSON'].includes(x.name)&&!(parent?.k==='member'&&key==='obj'&&!parent.computed))fail('intrínseco fuera de acceso directo: '+x.name,x.line);
    if(x.k==='name'&&x.name==='audioFixture'){
      if(!(parent?.k==='call'&&parent.callee?.k==='name'&&parent.callee.name==='fromB64'&&parent.args?.length===1)) {
        // In the AST argument record, parent can be the argument wrapper.
        if(!(parent?.e===x&&key==='e'))fail('fixture de solo lectura utilizado fuera de su argumento.',x.line);
      }
      fixtureUses++;
    }
    if(x.k==='member'){
      if(x.optional||!x.computed&&(x.prop?.k!=='str'||!keys.has(x.prop.v)))fail('propiedad fuera del perfil '+String(x.prop?.v),x.line);
      if(x.computed&&x.prop?.k==='str')fail('clave dinámica textual no admitida.',x.line);
    }
    if(x.k==='new'&&(x.callee?.k!=='name'||!['OfflineAudioContext','AudioContext','AudioBuffer','Float32Array','Uint8Array','ArrayBuffer','Error','TypeError','RangeError','Promise'].includes(x.callee.name)||x.args.some((a:any)=>a.spread)))fail('constructor fuera del perfil.',x.line);
    if(x.k==='obj')for(const p of x.props){if(p.kind!=='prop'||p.computed||p.key?.k!=='str'||!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(p.key.v)||['constructor','prototype','__proto__'].includes(p.key.v))fail('clave de objeto fuera del perfil.',x.line);}
    if(x.k==='call'&&x.optional)fail('llamada opcional fuera del perfil.',x.line);
    if(x.k==='assign'||x.k==='upd'){let t=x.target??x.e;while(t?.k==='member')t=t.obj;if(t?.k==='name'&&(globals.has(t.name)||reserved.has(t.name)||t.name==='fromB64'))fail('mutación de global reservada.',x.line);}
  });}
  if(!fixtureUses)fail('fixture original no utilizado.');
  const body=[...parseJs('var audioFixture=__AuroraAudioFixture();').body,...program.body.map((s:any)=>{
    if(s===matches[0])return parseJs('function fromB64(s){return __AuroraDecodeAudioFixture(s)}').body[0];
    const fast=s.k==='fn'&&exactFastLoops.get(s.name);
    if(fast&&JSON.stringify(normalized(s))===fast.ast){
      const prefix='var __auroraFastSample='+fast.helper+'(a,start,end);if(__auroraFastSample!==null)return __auroraFastSample;';
      return parseJs(fast.source.replace('{','{'+prefix)).body[0];
    }
    return s;
  })];
  const copyError='Math.max(...copied.map((v,i)=>Math.abs(v-pcm[200+i])))';
  const copyExpr=(s:string)=>(parseJs('var x='+s+';').body[0] as any).decls[0].init;
  const exactCopy=JSON.stringify(normalized(copyExpr(copyError)));
  let mapMayBeModified=false;for(const stmt of program.body)if(stmt!==matches[0])walk(stmt,x=>{if(x.k==='assign'||x.k==='upd'){const target=x.target??x.e;if(target?.k==='member'&&(target.computed||target.prop?.v==='map'))mapMayBeModified=true;}});
  const lowerCopy=(x:any):any=>{
    if(Array.isArray(x))return x.map(lowerCopy);
    if(x&&typeof x==='object'){
      if(!mapMayBeModified&&x.k==='call'&&JSON.stringify(normalized(x))===exactCopy)return copyExpr('(__AuroraAudioCopyError(copied,pcm,200) ?? '+copyError+')');
      return Object.fromEntries(Object.entries(x).map(([k,v])=>[k,metadata.has(k)?v:lowerCopy(v)]));
    }return x;
  };
  const peakLoop='for(var i=1;i<f.length;i++)if(f[i]>f[peak])peak=i;';
  const exactPeak=JSON.stringify(normalized(parseJs(peakLoop).body[0]));
  const lowered=lowerCopy(body);
  walk(lowered,x=>{
    if(x.k!=='fn'||x.name!=='analyse'||!Array.isArray(x.body))return;
    const idx=x.body.findIndex((s:any)=>JSON.stringify(normalized(s))===exactPeak);
    if(idx<=0)return;
    const init=x.body[idx-1];
    if(init?.k!=='decl'||init.decls.length!==1||init.decls[0]?.id?.name!=='peak'||init.decls[0].init?.k!=='num'||init.decls[0].init.v!==0)return;
    x.body.splice(idx,1,...parseJs('var __auroraFastPeak=__AuroraAudioPeak(f);if(__auroraFastPeak!==null)peak=__auroraFastPeak;else '+peakLoop).body);
  });
  const saved=[...GLOBALES_JS];
  try{
    GLOBALES_JS.clear();for(const g of [...globals,...reserved])GLOBALES_JS.add(g);
    GLOBALES_JS.delete('audioFixture');
    for(const [node,mark] of marcarAmbitos(lowered))if(mark==='noDeclerada')fail('global fuera del perfil '+(node as any).name,(node as any).line);
    const translated=traducir({...program,body:lowered} as JProgram,{hostAsync:true,hostFunctionScope:true});
    const packed=packAudioFixture(fixture);
    const code='-- Seis tonos: Web Audio nativo y fixture original reconstruido sin pérdida.\nJ.installAuroraAsyncHost()\n'+audioFixturePrelude(packed,fixture.length)+translated.lua;
    if(code.length>100000||/<\/script\b/i.test(code))fail('salida fuera del presupuesto editable.');
    return {code,language:'lua' as const,runtime:'seis-js-lua-async-binary-v1' as const,strategy:'fidelity' as const};
  }finally{GLOBALES_JS.clear();saved.forEach(g=>GLOBALES_JS.add(g));}
}
