// Import plain-text Lua projects without extracting an archive to disk.
// Only the supported editor documents are imported; ZIP decompression is bounded.
const MAX_ARCHIVE=8*1024*1024, MAX_FILE=400000, MAX_TOTAL=1000000, MAX_ENTRIES=80;
const isText=path=>/\.(html?|css|lua)$/i.test(path);
const decoder=new TextDecoder('utf-8',{fatal:true});
const crcTable=Uint32Array.from({length:256},(_,i)=>{
  let x=i;
  for(let bit=0;bit<8;bit++)x=(x&1)?(0xedb88320^(x>>>1)):x>>>1;
  return x>>>0;
});
function crc32(bytes){
  let crc=0xffffffff;
  for(const byte of bytes)crc=crcTable[(crc^byte)&255]^(crc>>>8);
  return (crc^0xffffffff)>>>0;
}
function pathName(raw){
  const name=String(raw).replaceAll('\\','/');
  if(!name||name.startsWith('/')||/^[a-z]:/i.test(name)||name.includes('\0')||
     name.split('/').some(s=>s==='..'||s==='.')||name.length>320)
    throw new Error('Ruta no válida dentro del proyecto.');
  return name;
}
async function inflate(bytes,expected){
  let reader;
  try{reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();}
  catch{throw new Error('Este navegador no admite descompresión ZIP Deflate. Prueba con los archivos sueltos.');}
  let total=0;
  const parts=[];
  try{
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      total+=value.byteLength;
      if(total>expected||total>MAX_FILE)throw new Error('El ZIP supera su tamaño declarado.');
      parts.push(value);
    }
  }catch(error){await reader.cancel().catch(()=>{});throw error;}
  if(total!==expected)throw new Error('Tamaño ZIP inconsistente.');
  const out=new Uint8Array(total);
  let offset=0;
  for(const part of parts){out.set(part,offset);offset+=part.length;}
  return out;
}
async function readZip(file){
  if(file.size>MAX_ARCHIVE)throw new Error('El ZIP supera 8 MiB.');
  const bytes=new Uint8Array(await file.arrayBuffer());
  const view=new DataView(bytes.buffer);
  const u16=offset=>view.getUint16(offset,true);
  const u32=offset=>view.getUint32(offset,true);
  let eocd=-1;
  for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--){
    if(u32(i)===0x06054b50&&i+22+u16(i+20)===bytes.length){eocd=i;break;}
  }
  if(eocd<0)throw new Error('ZIP inválido o incompleto.');
  const count=u16(eocd+10),centralSize=u32(eocd+12),centralOffset=u32(eocd+16);
  if(u16(eocd+4)||u16(eocd+6)||u16(eocd+8)!==count||count>MAX_ENTRIES||centralOffset+centralSize>eocd)
    throw new Error('ZIP multivolumen, ZIP64 o demasiado grande no compatible.');
  let cursor=centralOffset,total=0;
  const entries=[],names=new Set();
  for(let i=0;i<count;i++){
    if(cursor+46>centralOffset+centralSize||u32(cursor)!==0x02014b50)throw new Error('Directorio ZIP inválido.');
    const flags=u16(cursor+8),method=u16(cursor+10),crc=u32(cursor+16);
    const compressed=u32(cursor+20),size=u32(cursor+24);
    const nameLength=u16(cursor+28),extra=u16(cursor+30),comment=u16(cursor+32);
    const offset=u32(cursor+42),next=cursor+46+nameLength+extra+comment;
    if(next>centralOffset+centralSize)throw new Error('Entrada ZIP incompleta.');
    const name=pathName(decoder.decode(bytes.subarray(cursor+46,cursor+46+nameLength)));
    cursor=next;
    if(name.endsWith('/')||name.startsWith('__MACOSX/'))continue;
    if(names.has(name))throw new Error('El ZIP contiene nombres duplicados.');
    names.add(name);
    if(!isText(name))continue;
    if(flags&1||![0,8].includes(method)||size>MAX_FILE||compressed>MAX_ARCHIVE)
      throw new Error('Archivo ZIP cifrado, demasiado grande o con compresión no compatible.');
    total+=size;
    if(total>MAX_TOTAL)throw new Error('El texto descomprimido supera 1 MiB.');
    if(offset+30>centralOffset||u32(offset)!==0x04034b50)throw new Error('Cabecera ZIP inválida.');
    const data=offset+30+u16(offset+26)+u16(offset+28);
    if(data+compressed>centralOffset)throw new Error('Datos ZIP incompletos.');
    const payload=bytes.subarray(data,data+compressed);
    const out=method===0?payload:await inflate(payload,size);
    if(out.length!==size||crc32(out)!==crc)throw new Error('El ZIP contiene datos dañados.');
    entries.push([name,decoder.decode(out)]);
  }
  return entries;
}
function nameOf(path){return path.split('/').pop();}
function findMain(entries,preferred,pattern){
  const exact=[...entries.keys()].filter(path=>nameOf(path).toLowerCase()===preferred);
  if(exact.length===1)return exact[0];
  if(exact.length>1){
    exact.sort((a,b)=>a.split('/').length-b.split('/').length);
    if(exact[0].split('/').length<exact[1].split('/').length)return exact[0];
    throw new Error('Hay más de un '+preferred+'; importa un solo proyecto.');
  }
  const matching=[...entries.keys()].filter(path=>pattern.test(path));
  if(matching.length===1)return matching[0];
  if(matching.length>1)throw new Error('No se encontró un archivo principal único: '+preferred);
  return null;
}
function relativePath(from,reference){
  if(!reference||/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(reference))return null;
  const url=new URL(reference,new URL(from||'index.html','https://aurora-import.invalid/'));
  if(url.origin!=='https://aurora-import.invalid')return null;
  return decodeURIComponent(url.pathname.slice(1));
}
function buildEditors(entries,projectName){
  if(!entries.size)throw new Error('No hay archivos HTML, CSS o Lua para importar.');
  const index=findMain(entries,'index.html',/\.html?$/i);
  const styles=[],scripts=[],used=new Set();
  let html='',skipped=0,warnings=[];
  const add=(list,path)=>{
    if(!entries.has(path))throw new Error('Falta el archivo local '+path+' en el proyecto.');
    list.push(entries.get(path));used.add(path);
  };
  if(index){
    used.add(index);
    // Detached document: inspect and serialize only, never append to the host page.
    const doc=new DOMParser().parseFromString(entries.get(index),'text/html');
    for(const node of [...doc.querySelectorAll('style,link[rel~="stylesheet"]')]){
      if(node.tagName==='STYLE'){styles.push(node.textContent||'');node.remove();continue;}
      const path=relativePath(index,node.getAttribute('href'));
      if(path){add(styles,path);node.remove();}
    }
    for(const node of [...doc.querySelectorAll('script')]){
      const type=(node.getAttribute('type')||'').toLowerCase().trim();
      const src=node.getAttribute('src');
      if(type==='text/lua'||type==='application/lua'){
        const path=relativePath(index,src);
        if(src&&!path)throw new Error('Incluye los scripts Lua externos como archivos locales.');
        // Optional external compatibility adapters are not guest code in Aurora.
        if(path&&/(?:aurora[-_]fengari|fengari[-_]compat|aurora[-_]compat)\.lua$/i.test(path)){
          if(entries.has(path))used.add(path);skipped++;
        }else if(path)add(scripts,path);
        else scripts.push(node.textContent||'');
      }else skipped++;
      node.remove();
    }
    for(const node of [...doc.querySelectorAll('base')])node.remove();
    const full=/^\s*(?:<!doctype\s+html|<html\b)/i.test(entries.get(index));
    html=full?'<!doctype html>\n'+doc.documentElement.outerHTML:doc.body.innerHTML;
  }
  if(!styles.length){
    const css=findMain(entries,'style.css',/\.css$/i);
    if(css)add(styles,css);
  }
  if(!scripts.length){
    const lua=findMain(entries,'main.lua',/\.lua$/i);
    if(lua)add(scripts,lua);
  }
  if(skipped)warnings.push('Se omitieron '+skipped+' scripts auxiliares o JavaScript.');
  const extra=[...entries.keys()].filter(path=>!used.has(path));
  if(extra.length)warnings.push('Archivos adicionales no incluidos: '+extra.map(nameOf).join(', ')+'.');
  const code={html,css:styles.join('\n\n'),lua:scripts.join('\n\n')};
  if(Object.values(code).some(value=>value.length>100000)||Object.values(code).join('').length>250000)
    throw new Error('El proyecto excede el tamaño admitido por los editores.');
  return {code,label:'Importado · '+projectName.slice(0,56),warning:warnings.join(' ')};
}
export async function importPlaygroundFiles(files){
  const list=Array.from(files||[]);
  if(!list.length)throw new Error('Selecciona uno o más archivos.');
  if(list.length>MAX_ENTRIES)throw new Error('Demasiados archivos.');
  const zip=list.filter(f=>/\.zip$/i.test(f.name));
  if(zip.length&&(zip.length!==1||list.length!==1))throw new Error('Importa un ZIP o archivos sueltos, no ambos a la vez.');
  let entries,projectName;
  if(zip.length){
    entries=new Map(await readZip(zip[0]));
    projectName=zip[0].name.replace(/\.zip$/i,'');
  }else{
    entries=new Map();
    let total=0;
    for(const file of list){
      const path=pathName(file.webkitRelativePath||file.name);
      if(!isText(path))throw new Error('Archivo no compatible: '+file.name);
      if(entries.has(path)||file.size>MAX_FILE)throw new Error('Archivo duplicado o demasiado grande: '+file.name);
      total+=file.size;
      if(total>MAX_TOTAL)throw new Error('Los archivos de texto superan 1 MiB.');
      entries.set(path,decoder.decode(new Uint8Array(await file.arrayBuffer())));
    }
    projectName=list.find(file=>/\.html?$/i.test(file.name))?.name.replace(/\.html?$/i,'')||list[0].name.replace(/\.[^.]+$/,'');
  }
  return buildEditors(entries,projectName||'Proyecto');
}
