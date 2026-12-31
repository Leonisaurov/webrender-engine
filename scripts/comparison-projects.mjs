// Build-time inventory of the exact owned comparison documents. Never execute
// or fetch page scripts while inspecting them, and do not parse in the host DOM.
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {build} from 'esbuild';
export const SCRIPT_SLOT='<!-- AURORA_COMPARISON_SCRIPT_SLOT -->';
const sourceCandidates=new Set(['target/lua-grimorio.html','target/graphics-damage-combined.html','target/media-test/index.html','target/media-test/captions.html']);
const sha=s=>createHash('sha256').update(s).digest('hex');
const pagePath=/^target(?:-sites)?\/(?:[\w-]+\/)*[\w.-]+\.html?$/i;
const nativeLanguages=new Map([['','javascript'],['text/javascript','javascript'],['application/javascript','javascript'],['text/lua','lua']]);
const notes={
 'target/index.html':'Nebula: todavía faltan operaciones DOM y objetos de JavaScript (incluidos document.documentElement y colecciones).',
 'target/lua-polyglot.html':'Ritual: requiere preservar el módulo Lua precargado, require, metatables, DOMContentLoaded y task.wait.',
 'target/graphics-compositor-lab.html':'Laboratorio del motor anfitrión: no es un script de página invitada.',
 'target/graphics-demo.html':'Canvas 2D extendido: faltan gradientes, imágenes, ImageData, matrices y requestAnimationFrame en los perfiles de conversión.',
 'target/graphics-webgl.html':'WebGL: faltan bindings nativos equivalentes para el destino Lua.',
 'target/graphics-webgpu.html':'WebGPU: faltan bindings nativos equivalentes para el destino Lua.',
 'target/media-test/index.html':'Multimedia: las API y eventos del reproductor todavía no están incluidos en el perfil.',
 'target/media-test/audio.html':'Audio: el script y el fixture binario requieren una representación y bindings multimedia equivalentes.',
 'target/media-test/captions.html':'Subtítulos: faltan las API equivalentes de TextTrack y multimedia.',
 'target/media-test/mse.html':'MSE: los fixtures y MediaSource necesitan bindings Lua y preservación del orden de scripts.',
 'target/media-test/adaptive-hls.html':'HLS: requieres Fetch binario, XHR, MediaSource, URL y otras API todavía no incluidas.',
 'target/media-test/adaptive-dash.html':'DASH: requieres Fetch binario, XHR, MediaSource, URL y otras API todavía no incluidas.',
};
function inventoryTokens(source,HTMLTokenizer){
 const lexer=new HTMLTokenizer(source),scripts=[],resources=[],outside=[];
 let script=null;
 for(let token;(token=lexer.next());){
   if(script){
     if(token.type==='text')script.body+=token.data||'';
     else if(token.type==='end'&&token.name==='script'){scripts.push(script);script=null;}
     else throw new Error('Unexpected nested script token');
     continue;
   }
   if(token.type!=='start')continue;
   const attrs=Object.fromEntries(token.attrs||[]);
   if(Object.keys(attrs).some(k=>/^on[a-z]/i.test(k)))outside.push('inline-event');
   if(token.name==='base')outside.push('base');
   if(token.name==='script'){script={attrs,body:''};continue;}
   if(['link','img','source','video','audio','track','iframe'].includes(token.name)){
     const url=attrs.src||attrs.href||attrs.poster;
     if(url)resources.push(url.length<=2048?{tag:token.name,url}:{tag:token.name,bytes:Buffer.byteLength(url),sha256:sha(url),kind:'large-relative-or-data-url'});
   }
 }
 if(script)outside.push('unclosed-script');
 return {scripts,resources,outside};
}
function staticLocal(src,path,base){
 const root=new URL('https://aurora.invalid'+base),u=new URL(src,new URL(path,root));
 if(u.origin!==root.origin||u.username||u.password||u.search||u.hash||!u.pathname.startsWith(root.pathname+'target/'))return null;
 const relative=u.pathname.slice(root.pathname.length);
 if(!/^target\/(?:[\w-]+\/)*[\w.-]+\.(?:js|lua)$/i.test(relative))return null;
 return relative;
}
export async function buildComparisonInventory(available,labels,base,dist='dist'){
 const src=(await build({entryPoints:['src/engine/html/tokenizer.ts'],bundle:true,format:'esm',platform:'node',write:false})).outputFiles[0].text;
 const {HTMLTokenizer}=await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'));
 const entries=[];
 for(const path of available){
   if(!pagePath.test(path))throw new Error('Unsupported comparison path '+path);
   const html=await readFile(dist+'/'+path,'utf8'),model=inventoryTokens(html,HTMLTokenizer);
   const scripts=[];
   for(const item of model.scripts){
     const attrs=item.attrs,type=(attrs.type||'').toLowerCase().trim(),kind=nativeLanguages.get(type)||type||'javascript';
     const ref=attrs.src?staticLocal(attrs.src,path,base):null;
     let content=attrs.src?null:item.body;
     if(ref)try{content=await readFile(dist+'/'+ref,'utf8');}catch{}
     scripts.push({kind,src:attrs.src||null,path:ref,async:'async'in attrs,defer:'defer'in attrs,bytes:content===null?null:Buffer.byteLength(content),sha256:content===null?null:sha(content),noop:content!==null&&/^\s*(?:void 0;?)?\s*$/.test(content)});
   }
   const entry={path,label:labels[path]||path,sha256:sha(html),scripts,resources:model.resources,status:'blocked',note:notes[path]||'Todavía no se ha calificado este proyecto completo.'};
   if(!scripts.length){entry.status='static';entry.note='Documento estático: no contiene scripts de página que convertir.';}
   else if(scripts.every(s=>s.noop)){entry.status='static';entry.note='Solo contiene un marcador de prueba sin efecto; no hay programa de página que convertir.';}
   else if(path==='target/graphics-demo.html'||path==='target/graphics-webgl.html'||path==='target/graphics-webgpu.html'||path==='target/index.html'){
     const graphics=path==='target/graphics-demo.html',webgl=path==='target/graphics-webgl.html',webgpu=path==='target/graphics-webgpu.html',script=webgpu?'graphics-webgpu.js':webgl?'graphics-webgl.js':graphics?'graphics-demo.js':'app.js';
     const m=html.match(webgpu?/<script src="graphics-webgpu\.js"><\/script>(?=\s*<\/body>\s*<\/html>\s*$)/i:webgl?/<script src="graphics-webgl\.js"><\/script>(?=\s*<\/body>\s*<\/html>\s*$)/i:graphics?/<script src="graphics-demo\.js"><\/script>(?=\s*<\/body>\s*<\/html>\s*$)/i:/<script src="app\.js"><\/script>(?=\s*<\/body>\s*<\/html>\s*$)/i);
     const item=model.scripts[0];
     if(!m||model.scripts.length!==1||model.outside.length||Object.keys(item.attrs).length!==1||item.attrs.src!==script||item.body!==''||html.includes(SCRIPT_SLOT))throw new Error('External classic source declaration changed.');
     const ref=staticLocal(item.attrs.src,path,base);if(!ref)throw new Error('External source path invalid.');
     const code=await readFile(dist+'/'+ref,'utf8');
     entry.status='copy';entry.note=webgpu?'Copia editable del WebGPU original; Fidelidad usa la cola asíncrona, recursos y bindings nativos de Lua. Legible aún no admite estos objetos.':webgl?'Copia editable del WebGL/WebGL2 original; Fidelidad usa bindings nativos Lua, Legible aún no admite estos objetos.':graphics?'Copia editable del script externo original, Canvas 2D ampliado en Fidelidad.':'Copia editable del script externo y sus rutas de recursos originales; Fidelidad incluye las operaciones DOM, temporizadores y patrones literales acotados de esta demostración.';
     entry.project={html:html.slice(0,m.index)+SCRIPT_SLOT+html.slice(m.index+m[0].length),css:'',lua:'',javascript:code,language:'javascript',runtime:'plain',strategy:'original',comparison:path,externalScript:script};
   }

   else if(path==='target/media-test/adaptive-hls.html'||path==='target/media-test/adaptive-dash.html'){
     const script='adaptive-player.js',m=html.match(/<script src="adaptive-player\.js"><\/script>(?=\s*<\/body>\s*(?:<\/html>\s*)?$)/i),item=model.scripts[0];
     if(!m||model.scripts.length!==1||model.outside.length||Object.keys(item.attrs).length!==1||item.attrs.src!==script||item.body!==''||html.includes(SCRIPT_SLOT))throw new Error('Adaptive classic source declaration changed.');
     const ref=staticLocal(item.attrs.src,path,base);if(!ref)throw new Error('Adaptive source path invalid.');
     const code=await readFile(dist+'/'+ref,'utf8');
     entry.status='copy';entry.note='Copia editable del reproductor y rutas originales. Fidelidad admite manifiestos HLS/DASH acotados, Fetch y XHR binarios, MediaSource y eventos nativos; Legible todavía no admite este programa.';
     entry.project={html:html.slice(0,m.index)+SCRIPT_SLOT+html.slice(m.index+m[0].length),css:'',lua:'',javascript:code,language:'javascript',runtime:'plain',strategy:'original',comparison:path,externalScript:script};
   }
   else if(path==='target/media-test/mse.html'||path==='target/media-test/audio.html'){
     const audio=path==='target/media-test/audio.html',fixturePath=audio?'audio-fixture.js':'mse-fixture.js';
     const matches=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script\s*>/gi)];
     if(matches.length!==2||model.scripts.length!==2||model.outside.length||html.includes('<!-- AURORA_COMPARISON_BUNDLE_'))throw new Error('MSE source declaration shape changed.');
     const external=model.scripts[0],inline=model.scripts[1];
     if(Object.keys(external.attrs).length!==1||external.attrs.src!==fixturePath||external.body!==''||Object.keys(inline.attrs).length||matches[1][1]!==inline.body)throw new Error('MSE script declaration changed.');
     const ref=staticLocal(fixturePath,path,base);if(!ref)throw new Error('MSE fixture source path invalid.');
     const fixture=await readFile(dist+'/'+ref,'utf8'),bundle=[
       {kind:'js-external',path:fixturePath,source:fixture,slot:'<!-- AURORA_COMPARISON_BUNDLE_0 -->'},
       {kind:'js-inline',source:inline.body,slot:'<!-- AURORA_COMPARISON_BUNDLE_1 -->'}
     ];
     let result='',offset=0;
     for(let i=0;i<2;i++){result+=html.slice(offset,matches[i].index)+bundle[i].slot;offset=matches[i].index+matches[i][0].length;}
     result+=html.slice(offset);
     entry.status='copy';entry.note=audio?'Código Web Audio editable; fixture de datos original de solo lectura. Fidelidad conserva los bytes y usa audio nativo; Legible aún no admite estos objetos.':'Copia editable de fixture binario y script MSE, conserva su orden. Fidelidad usa MediaSource real y bytes exactos; Legible todavía no admite estos objetos.';
     entry.project={html:result,css:'',lua:'',javascript:audio?inline.body:fixture,language:'javascript',runtime:'plain',strategy:'original',comparison:path,bundle};
   }
   else if(path==='target/lua-polyglot.html'){
     const matches=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script\s*>/gi)];
     const expected=[{kind:'lua-inline',type:'text/lua',src:null},{kind:'lua-module',type:'text/lua-module',src:'lua-polyglot-model.lua'},{kind:'lua-defer',type:'text/lua',src:'lua-polyglot.lua'}];
     if(matches.length!==expected.length||model.scripts.length!==expected.length||model.outside.length||html.includes('<!-- AURORA_COMPARISON_BUNDLE_'))throw new Error('Ritual source declaration shape changed.');
     const bundle=[];let source='',position=0;
     for(let i=0;i<expected.length;i++){
       const item=model.scripts[i],want=expected[i],m=matches[i],a=item.attrs;
       if(a.type!==want.type||(a.src??null)!==want.src||Object.keys(a).some(k=>!['type','src','defer'].includes(k))||('defer'in a)!==(want.kind==='lua-defer')||m[1]!==item.body)throw new Error('Ritual source declaration changed at '+i);
       const slot='<!-- AURORA_COMPARISON_BUNDLE_'+i+' -->';
       const ref=want.src?staticLocal(want.src,path,base):null;
       if(want.src&&!ref)throw new Error('Ritual source path invalid');
       const code=ref?await readFile(dist+'/'+ref,'utf8'):item.body;
       bundle.push({kind:want.kind,source:code,...(want.src?{path:want.src}:{}),...(want.kind==='lua-module'?{moduleName:'./'+want.src.replace(/\.lua$/,'')}:{}),slot});
       source+=html.slice(position,m.index)+slot;position=m.index+m[0].length;
     }
     source+=html.slice(position);
     entry.status='copy';entry.note='Copia editable de tres scripts con el módulo y su orden originales. Fidelidad convierte el conjunto; Legible todavía no admite el módulo y task.wait.';
     entry.project={html:source,css:'',lua:bundle[0].source,javascript:'',language:'lua',runtime:'plain',strategy:'original',comparison:path,bundle};
   }
   else if(sourceCandidates.has(path)){
     // Restrict exact byte extraction to a single verified inline tail script.
     // The actual HTML tokenizer independently checks the regex's one match,
     // language, text, attribute shape and lack of other executable handlers.
     const matches=[...html.matchAll(/<script(?:\s+type=["']text\/lua["'])?\s*>([\s\S]*?)<\/script\s*>(?=\s*(?:<\/body\s*>\s*<\/html\s*>)?\s*$)/gi)];
     const item=model.scripts[0],m=matches[0],kind=item&&nativeLanguages.get((item.attrs.type||'').toLowerCase().trim());
     if(!kind||model.scripts.length!==1||matches.length!==1||model.outside.length||Object.keys(item.attrs).some(key=>key!=='type')||m[1]!==item.body||html.includes(SCRIPT_SLOT))throw new Error('Comparison source-copy structure changed: '+path);
     const source=html.slice(0,m.index)+SCRIPT_SLOT+html.slice(m.index+m[0].length);
     entry.status='copy';entry.note='Copia editable; conserva el HTML y la posición del script original. Pulsa Ejecutar explícitamente.'+(path==='target/media-test/index.html'?' Conversión Fidelidad calificada para los eventos de reproducción; Legible todavía no admite este programa.':path==='target/media-test/captions.html'?' Fidelidad convierte la lectura de subtítulos y los eventos cuechange; Legible todavía no admite este programa.':'');
     entry.project={html:source,css:'',lua:kind==='lua'?item.body:'',javascript:kind==='javascript'?item.body:'',language:kind,runtime:'plain',strategy:'original',comparison:path};
   }
   entries.push(entry);
 }
 return {schema:1,entries};
}
