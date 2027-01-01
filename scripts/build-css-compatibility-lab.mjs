import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
const escape=text=>String(text??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const nav='<nav aria-label="Navegación del laboratorio"><a href="index.html">Índice</a><a href="visual.html">Casos visuales</a><a href="observations.html">Valores medidos</a><a href="evidence-1.html">Evidencia del master</a></nav>';
const page=(title,body,script='')=>'<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+escape(title)+'</title><link rel="stylesheet" href="lab.css"></head><body>'+nav+'<main><h1>'+escape(title)+'</h1>'+body+'</main>'+script+'</body></html>\n';
const labels={'canonical-longhand':'Propiedades estándar','draft-property':'Propiedades borrador','shorthand':'Abreviaturas','alias':'Alias','additional-recognition-key':'Reconocimiento adicional','api-surface':'API CSSOM','at-rule':'Reglas @','css-wide-keyword':'Palabras clave globales','descriptor':'Descriptores','dynamic-name-surface':'Nombres dinámicos','pseudo-class':'Pseudoclases','pseudo-element':'Pseudoelementos','selector-combinator':'Combinadores','unit':'Unidades','value-family':'Familias de valores','value-function':'Funciones de valores'};
const compact=value=>escape(typeof value==='string'?value:JSON.stringify(value??null,null,2));
const short=s=>escape(String(s).slice(0,12));
const repo='https://github.com/Leonisaurov/webrender-engine';
const statusName={UNTESTED:'SIN MEDIR',PARTIAL:'PARCIAL',QUALIFIED:'CALIFICADO',FAIL:'FALLO MEDIDO',NOT_APPLICABLE:'NO APLICA'};
const sourceRef=(path,sha)=>'<a href="'+repo+'/blob/'+encodeURIComponent(sha)+'/'+escape(path)+'">'+escape(path)+' · '+short(sha)+'</a>';
const runRef=id=>id?'<a href="'+repo+'/actions/runs/'+escape(id)+'">ejecución '+escape(id)+'</a>':'sin ejecución registrada';
function grouped(manifest){
 const result={};for(const item of manifest.items)(result[item.c]??=[]).push(item);
 return result;
}
export async function buildCssCompatibilityLab(dist='dist'){
 const root=join(dist,'target/css-compatibility');
 const raw=await readFile(join(root,'manifest.json'),'utf8');const m=JSON.parse(raw);
 if(raw.length>300000||m.items.length!==m.counts.totalRecords||m.items.length*m.dimensions.length!==m.counts.rows||new Set(m.items.map(i=>i.id)).size!==m.items.length)throw Error('CSS lab inventory integrity/size');
 const known={};for(const item of m.items){if(item.d.length!==m.dimensions.length||item.d.some(i=>!m.states[i]))throw Error(item.id);for(const d of item.d){const k=m.states[d];known[k]=(known[k]??0)+1;}}
 for(const [k,v] of Object.entries(m.counts.statuses))if((known[k]??0)!==v)throw Error('CSS lab state denominator mismatch '+k);
 const observations=JSON.parse(await readFile(join(root,'baseline-measurements.json'),'utf8'));
 if(observations.sourceBaseline!==m.source.demoBaseline||!observations.measurementRun||!observations.selected||!observations.fontControls)throw Error('CSS lab missing actual baseline evidence');
 const files=[],demoLabels={'target/css-compatibility/index.html':'CSS · Laboratorio de compatibilidad','target/css-compatibility/visual.html':'CSS · Casos visuales','target/css-compatibility/observations.html':'CSS · Valores medidos'};
 async function put(name,title,content,script=''){
  const text=page(title,content,script);if(Buffer.byteLength(text)>90000)throw Error('CSS lab page exceeds bound '+name);
  await writeFile(join(root,name),text);files.push(name);demoLabels['target/css-compatibility/'+name]=title;
 }
 const categoryList=[],searchIndex=[];
 for(const [category,items] of Object.entries(grouped(m))){
  const label=labels[category]||category,links=[];
  const counts={P:0,U:0,F:0,Q:0,N:0};
  for(const item of items)for(const code of item.d){const k=m.states[code];counts[({PARTIAL:'P',UNTESTED:'U',FAIL:'F',QUALIFIED:'Q',NOT_APPLICABLE:'N'})[k]]++;}
  for(let offset=0;offset<items.length;offset+=36){
   const n=1+offset/36,name='inventory-'+category+'-'+n+'.html',chunk=items.slice(offset,offset+36);
   links.push('<a href="'+name+'">'+(offset+1)+'–'+(offset+chunk.length)+'</a>');
   let rows='';
   for(const item of chunk){
    const key='item-'+encodeURIComponent(item.id).replaceAll('%','-');
    searchIndex.push({name:item.n,category:label,href:name+'#'+key});
    const counts=item.d.map((v,i)=>({name:m.dimensions[i],status:statusName[m.states[v]],current:item.current[i].length,stale:item.stale[i].length}));
    rows+='<tr id="'+key+'"><th scope="row"><code>'+escape(item.n)+'</code></th><td>'+counts.map(x=>'<span class="tag">'+escape(x.name)+': '+escape(x.status)+(x.current?' ('+x.current+' actual)':'')+(x.stale?' ('+x.stale+' obsoleta)':'')+'</span>').join('')+'</td></tr>';
   }
   await put(name,'CSS · '+label+' '+n,'<p>Inventario del master '+short(m.source.masterRevision)+'; no equivale a medición de la demo. '+items.length+' elementos en esta categoría. Cada estado se refiere a una dimensión.</p><table><caption>Elementos '+(offset+1)+' a '+(offset+chunk.length)+'</caption><thead><tr><th scope="col">Nombre</th><th scope="col">Dimensiones de evidencia</th></tr></thead><tbody>'+rows+'</tbody></table><p><a href="index.html#categories">Volver a categorías</a></p>');
  }
  categoryList.push('<li><strong>'+escape(label)+'</strong> · '+items.length+' registros · '+counts.U+' dimensiones sin medir; '+counts.P+' parciales; '+counts.F+' fallos. Páginas '+links.join(' · ')+'</li>');
 }
 if(searchIndex.length!==m.items.length)throw Error('CSS lab search coverage');
 await writeFile(join(root,'search-index.json'),JSON.stringify(searchIndex));
 const evidenceLinks=[];
 for(let offset=0;offset<m.evidence.length;offset+=5){
  const n=1+offset/5,name='evidence-'+n+'.html',chunk=m.evidence.slice(offset,offset+5);evidenceLinks.push('<a href="'+name+'">'+(offset+1)+'–'+(offset+chunk.length)+'</a>');
  const content=chunk.map(record=>'<section><h2>'+escape(record.caseId)+'</h2><p>'+sourceRef(record.fixture,record.fixtureRevision)+' · '+runRef(record.execution.runId)+' · checkout '+short(record.execution.checkoutSha)+' · '+escape(record.historical?'histórica':record.execution.outcome)+'</p>'+record.assertions.map(a=>'<details><summary>'+escape(a.id)+' · '+escape(a.status)+' · '+(a.assertionExecuted?(a.assertionPassed===true?'aserción aprobada':a.assertionPassed===false?'aserción fallida':'medido sin aserción'):'sin ejecutar')+'</summary><p>'+escape(a.dimension)+' · '+escape(a.inventoryIds.join(', '))+'</p><h3>Esperado</h3><pre>'+compact(a.expected)+'</pre><h3>Observado</h3><pre>'+compact(a.observed)+'</pre><ul>'+a.limitations.map(z=>'<li>'+escape(z)+'</li>').join('')+'</ul></details>').join('')+'</section>').join('');
  await put(name,'CSS · Evidencia '+n,'<p>Registro original de la rama de desarrollo, no prueba de la demo pública. Una ejecución verde puede contener observaciones históricas o no afirmadas; los estados actuales están en el inventario.</p>'+content);
 }
 const observedRows=Object.entries(observations.selected).map(([id,v])=>{
  const differ=JSON.stringify(v.aurora)!==JSON.stringify(v.reference)||JSON.stringify(v.geometry.aurora)!==JSON.stringify(v.geometry.reference);
  return '<tr><th scope="row"><code>'+escape(id)+'</code><br>'+ escape(observations.dispositions?.[id]?.status??(differ?'Diferencia observada':'Coincidencia en estos valores'))+'<p class="tiny">'+escape(observations.dispositions?.[id]?.note??'')+'</p>'+'</th><td><pre>'+compact(v.aurora)+'</pre>caja '+escape(v.geometry.aurora.join(' × '))+'</td><td><pre>'+compact(v.reference)+'</pre>caja '+escape(v.geometry.reference.join(' × '))+'</td></tr>';
 }).join('');
 const supportRows=Object.keys(observations.support.aurora).map(k=>'<tr><th scope="row">'+escape(k)+'</th><td>'+escape(observations.support.aurora[k])+'</td><td>'+escape(observations.support.reference[k])+'</td></tr>').join('');
 const extras=m.extraObservations.map(x=>'<li><strong>'+escape(x.status)+'</strong> · '+escape(x.summary)+' '+short(x.rev)+' · '+runRef(x.run)+'</li>').join('');
 const fonts=observations.fontControls;
 const visualRows=observations.visual.map(v=>'<tr><th scope="row">'+escape(v.id)+'</th><td>'+v.mismatched+' / '+v.pixels+'</td><td>'+v.percent+'%</td></tr>').join('');
 await put('observations.html','CSS · Valores medidos','<p class="warn">Observaciones archivadas sobre el motor base demo '+short(observations.sourceBaseline)+'; checkout de medición '+short(observations.executedCheckout)+' · '+runRef(observations.measurementRun)+' · viewport 640×480, DPR 1. No son afirmaciones globales de conformidad ni actualizaciones automáticas del master. Los casos visuales se dibujan con el motor que estás usando.</p><p>Originales '+escape(observations.visual.length)+' secciones de captura. Controles de font-stretch: '+(fonts.auroraControlsMatch?'las anchuras de las dos fuentes de control coinciden y los avances de condensed/expanded seleccionados también (32/64 px); CSSOM aún difiere, no se demuestra conformidad de todos los glifos':'las fuentes de control no igualan la referencia: no se puede atribuir una diferencia visual únicamente al stretch')+'.</p><pre>'+compact(fonts)+'</pre><table><caption>CSSOM y geometría observadas</caption><thead><tr><th scope="col">Prueba</th><th scope="col">Aurora</th><th scope="col">Chromium</th></tr></thead><tbody>'+observedRows+'</tbody></table><h2>CSS.supports()</h2><p>Un rechazo de una declaración inválida es un comportamiento esperado, no una falta de soporte.</p><table><thead><tr><th scope="col">Expresión</th><th scope="col">Aurora</th><th scope="col">Chromium</th></tr></thead><tbody>'+supportRows+'</tbody></table><h2>Capturas visuales por sección</h2><p>Medidas de páginas alineadas por sección; diferencias incluyen texto, altura y otras propiedades. No son umbrales de conformidad. <a href="'+repo+'/actions/runs/'+escape(observations.measurementRun)+'/artifacts/'+escape(observations.artifactId)+'">PNG y JSON de la ejecución</a>.</p><table><thead><tr><th scope="col">Sección</th><th scope="col">Píxeles distintos</th><th scope="col">Porcentaje</th></tr></thead><tbody>'+visualRows+'</tbody></table><h2>Excepción de degradado aislada</h2><p>La prueba peligrosa está separada del dibujo por defecto. '+observations.gradientMinimal.filter(x=>x.observed).length+' de '+observations.gradientMinimal.length+' casos mínimos lanzaron una excepción de punto flotante.</p><pre>'+compact(observations.gradientMinimal.filter(x=>x.observed))+'</pre><h2>Otras discrepancias y límites preservados</h2><ul>'+extras+'</ul>');
 const limits=m.limitations.map(v=>'<li>'+escape(v)+'</li>').join('');
 await put('index.html','CSS · Laboratorio de compatibilidad','<p>Explora diferencias reales, controles positivos y la cobertura pendiente. <strong>Esta no es una puntuación de compatibilidad.</strong></p><section><h2>Pruebas visibles</h2><p><a href="visual.html">Abrir casos visuales</a> · fuentes y font-stretch, line-height, posición de fondo, tamaños, variables y controles de recuperación.</p><p><a href="observations.html">Abrir valores CSSOM y geometría medidos</a>. Navega con los modos Aurora, Referencia, lado a lado o deslizador. Usa el mismo viewport.</p></section><section><h2>Dos revisiones distintas</h2><p>Demo medida: <code>'+escape(m.source.demoBaseline)+'</code>.</p><p>Inventario CSS master (PR #7, rama independiente): <code>'+escape(m.source.masterRevision)+'</code>. No se ha integrado automáticamente. '+sourceRef('css-fidelity/ledger.md',m.source.masterRevision)+'</p><p>Inventario fuente: <code>'+escape(m.source.inventoryDigest)+'</code></p></section><section><h2>Cobertura del master</h2><p><strong>'+m.counts.totalRecords+'</strong> registros ('+m.counts.propertyRecords+' de propiedades; '+m.counts.nonPropertySurfaceRecords+' no propiedades) × '+m.counts.dimensions+' dimensiones = <strong>'+m.counts.rows+'</strong> filas.</p><ul>'+Object.entries(m.counts.statuses).map(([k,v])=>'<li>'+escape(statusName[k])+': '+v+'</li>').join('')+'</ul><p>'+m.counts.evidenceRecords+' casos, '+m.counts.assertionGroups+' grupos de aserciones; '+m.counts.currentSubcases+' subcasos actuales y '+m.counts.staleSubcases+' obsoletos retenidos. '+escape(m.differential.masterLatest)+'</p><p>1. PARCIAL = alcance acotado. 2. SIN MEDIR = sin evidencia actual; no significa incompatible. 3. Histórico, obsoleto y sin aserción quedan visibles, no cuentan como fallos actuales.</p></section><section id="categories"><h2>Inventario navegable</h2><p>Abre solo la categoría que te interesa. Cada página contiene hasta 36 registros. La búsqueda opcional devuelve hasta 30 coincidencias; sin scripts, siguen disponibles los enlaces.</p><form id="lab-search" hidden><label for="lab-query">Buscar nombre de propiedad o categoría</label><input id="lab-query" type="search" autocomplete="off"><button type="submit">Buscar</button><p id="lab-search-status" role="status"></p><ul id="lab-search-results"></ul></form><ul>'+categoryList.join('')+'</ul><p><a href="manifest.json">Manifest completo JSON</a></p></section><section><h2>Evidencia y pendientes del master</h2><p>'+evidenceLinks.join(' · ')+'</p><ul>'+extras+'</ul></section><section><h2>Límites del inventario</h2><ul>'+limits+'</ul><h3>Superficies de código revisadas</h3><ul>'+m.sourceGroups.map(x=>'<li><strong>'+escape(x.area)+'</strong> · '+escape(x.auditStatus)+' · '+escape(x.notes)+'</li>').join('')+'</ul><p>'+sourceRef('css-fidelity/inventory.json',m.source.masterRevision)+' · '+sourceRef('css-fidelity/fidelity-matrix.json',m.source.masterRevision)+' · '+sourceRef('css-fidelity/evidence-cases.json',m.source.masterRevision)+'</p></section>','<script src="search.js"></script>');
 if(files.length>48)throw Error('CSS lab page count bound');
 return {labels:demoLabels,files,counts:m.counts};
}
if(process.argv[1]&&process.argv[1].endsWith('build-css-compatibility-lab.mjs'))console.log('CSS_LAB_BUILD',JSON.stringify(await buildCssCompatibilityLab(process.argv[2]||'dist')));
