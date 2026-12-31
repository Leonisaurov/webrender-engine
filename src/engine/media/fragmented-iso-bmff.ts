/** Portable, bounded fragmented ISO BMFF demultiplexing foundation.
 * No browser MediaSource, DOM, networking, decoding, or playback dependency.
 * The caller owns the bytes. Sample offsets address the original byte stream.
 * Deliberately scoped to unencrypted fragmented AVC/AAC with explicit data
 * placement; unsupported constructions fail closed rather than guess.
 */
export type FragmentedTrack = Readonly<{id:number;timescale:number;handler:'vide'|'soun';codec:'avc1'|'mp4a';configuration?:Uint8Array;defaultDescription:number;defaultDuration:number;defaultSize:number;defaultFlags:number}>;
export type FragmentedInit = Readonly<{tracks:ReadonlyMap<number,FragmentedTrack>}>;
export type FragmentedSample = Readonly<{trackId:number;dts:number;pts:number;duration:number;size:number;offset:number;keyframe:boolean}>;
type Box={type:string;start:number;body:number;end:number};
const MAX_BOXES=65536, MAX_SAMPLES=100000, MAX_BYTES=64*1024*1024;
function reject(reason:string):never{throw new RangeError('Portable fMP4: '+reason);}
function safe(n:number,reason:string){if(!Number.isSafeInteger(n))reject(reason);return n;}
class Reader {
 readonly d:DataView; readonly bytes:Uint8Array; boxesRead=0;
 constructor(bytes:Uint8Array){this.bytes=bytes;if(bytes.byteLength>MAX_BYTES)reject('input exceeds byte budget');this.d=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);}
 need(p:number,n:number,end=this.bytes.length){if(!Number.isSafeInteger(p)||!Number.isSafeInteger(n)||p<0||n<0||p+n>end)reject('truncated box or field');}
 u8(p:number,end?:number){this.need(p,1,end);return this.d.getUint8(p);}
 u32(p:number,end?:number){this.need(p,4,end);return this.d.getUint32(p);}
 u16(p:number,end?:number){this.need(p,2,end);return this.d.getUint16(p);}
 i32(p:number,end?:number){this.need(p,4,end);return this.d.getInt32(p);}
 u64(p:number,end?:number){this.need(p,8,end);const v=this.d.getBigUint64(p);if(v>BigInt(Number.MAX_SAFE_INTEGER))reject('64-bit field exceeds exact number range');return Number(v);}
 type(p:number,end?:number){this.need(p,4,end);return String.fromCharCode(...this.bytes.subarray(p,p+4));}
 boxes(start=0,end=this.bytes.length):Box[]{
  const out:Box[]=[];this.need(start,end-start);let p=start;
  while(p<end){
   if(++this.boxesRead>MAX_BOXES)reject('box count budget');
   this.need(p,8,end);let n=this.u32(p,end),head=8;const type=this.type(p+4,end);
   if(n===1){n=this.u64(p+8,end);head=16;}else if(n===0){if(start!==0||end!==this.bytes.length)reject('nested zero-sized box');n=end-p;}
   if(n<head||n>end-p)reject('invalid box size '+type);
   out.push({type,start:p,body:p+head,end:p+n});p+=n;
  }return out;
 }
 kids(b:Box){return this.boxes(b.body,b.end);}
 one(boxes:Box[],type:string,optional=false):Box|undefined{const matches=boxes.filter(b=>b.type===type);if(matches.length>1||!optional&&matches.length!==1)reject('missing or repeated '+type);return matches[0];}
 full(b:Box){const n=this.u32(b.body,b.end);return {version:n>>>24,flags:n&0xffffff,p:b.body+4};}
}
function descriptors(r:Reader,start:number,end:number){
 const out:{tag:number;body:number;end:number}[]=[];let p=start;
 while(p<end){if(out.length>=64)reject('descriptor count budget');const tag=r.u8(p++,end);let size=0,complete=false;for(let i=0;i<4;i++){const v=r.u8(p++,end);size=size*128+(v&127);if(!(v&128)){complete=true;break;}}if(!complete||size>end-p)reject('invalid MPEG-4 descriptor length');out.push({tag,body:p,end:p+size});p+=size;}
 return out;
}
function aacConfiguration(r:Reader,entry:Box):Uint8Array{
 r.need(entry.body,28,entry.end);if(r.u16(entry.body+8,entry.end)!==0)reject('unsupported audio sample entry version');
 const esds=r.one(r.boxes(entry.body+28,entry.end),'esds')!,f=r.full(esds);if(f.version!==0||f.flags!==0)reject('unsupported esds full box');
 const es=descriptors(r,f.p,esds.end).filter(d=>d.tag===3);if(es.length!==1)reject('missing or repeated ES descriptor');let p=es[0].body;r.need(p,3,es[0].end);p+=2;const fl=r.u8(p++,es[0].end);if(fl&128)p+=2;if(fl&64){const n=r.u8(p++,es[0].end);p+=n;}if(fl&32)p+=2;r.need(p,0,es[0].end);
 const dc=descriptors(r,p,es[0].end).filter(d=>d.tag===4);if(dc.length!==1)reject('missing or repeated decoder config');r.need(dc[0].body,13,dc[0].end);if(r.u8(dc[0].body,dc[0].end)!==0x40)reject('unsupported non-AAC decoder object type');
 const asc=descriptors(r,dc[0].body+13,dc[0].end).filter(d=>d.tag===5);if(asc.length!==1||asc[0].end-asc[0].body<2||asc[0].end-asc[0].body>64)reject('invalid AAC decoder specific config');return new Uint8Array(r.bytes.subarray(asc[0].body,asc[0].end));
}
export function parseFragmentedInit(bytes:Uint8Array):FragmentedInit{
 const r=new Reader(bytes),top=r.boxes(),moov=r.one(top,'moov')!,root=r.kids(moov),mvex=r.one(root,'mvex')!;
 const defaults=new Map<number,{defaultDescription:number;defaultDuration:number;defaultSize:number;defaultFlags:number}>();
 for(const box of r.kids(mvex).filter(b=>b.type==='trex')){const f=r.full(box);if(f.version!==0||f.flags!==0)reject('unsupported trex full box');const id=r.u32(f.p,box.end);if(!id||defaults.has(id))reject('duplicate or invalid trex track');const defaultDescription=r.u32(f.p+4,box.end);if(defaultDescription!==1)reject('unsupported sample description index');defaults.set(id,{defaultDescription,defaultDuration:r.u32(f.p+8,box.end),defaultSize:r.u32(f.p+12,box.end),defaultFlags:r.u32(f.p+16,box.end)});}
 const tracks=new Map<number,FragmentedTrack>();
 for(const t of root.filter(b=>b.type==='trak')){
  if(tracks.size>=8)reject('track count budget');
  const children=r.kids(t),tkhd=r.one(children,'tkhd')!,tfull=r.full(tkhd);if(tfull.version>1)reject('unknown tkhd version');
  const id=r.u32(tfull.p+(tfull.version===1?16:8),tkhd.end);if(!id||tracks.has(id))reject('duplicate or invalid track');
  const mdia=r.one(children,'mdia')!,mdchildren=r.kids(mdia),mdhd=r.one(mdchildren,'mdhd')!,mfull=r.full(mdhd);if(mfull.version>1)reject('unknown mdhd version');
  const timescale=r.u32(mfull.p+(mfull.version===1?16:8),mdhd.end);if(!timescale)reject('zero track timescale');
  const hdlr=r.one(mdchildren,'hdlr')!,hfull=r.full(hdlr),handler=r.type(hfull.p+4,hdlr.end);if(handler!=='vide'&&handler!=='soun')reject('unsupported track handler '+handler);
  const minf=r.one(mdchildren,'minf')!,stbl=r.one(r.kids(minf),'stbl')!,stsd=r.one(r.kids(stbl),'stsd')!,sfull=r.full(stsd);
  if(sfull.version!==0||r.u32(sfull.p,stsd.end)!==1)reject('requires a single sample description');
  const entry=r.boxes(sfull.p+4,stsd.end);if(entry.length!==1)reject('sample description count mismatch');
  const codec=entry[0].type;if(handler==='vide'&&codec!=='avc1'||handler==='soun'&&codec!=='mp4a')reject('unsupported or encrypted sample description '+codec);
  const d=defaults.get(id);if(!d)reject('missing fragment defaults');
  let configuration:Uint8Array|undefined;
  if(codec==='avc1'){r.need(entry[0].body,78,entry[0].end);const avcc=r.one(r.boxes(entry[0].body+78,entry[0].end),'avcC')!;configuration=new Uint8Array(bytes.subarray(avcc.body,avcc.end));if(!configuration.length)reject('empty AVC configuration');}else configuration=aacConfiguration(r,entry[0]);
  tracks.set(id,Object.freeze({id,timescale,handler,codec:codec as 'avc1'|'mp4a',configuration,...d}));
 }
 if(!tracks.size||tracks.size!==defaults.size)reject('track/default mismatch');return Object.freeze({tracks});
}
export function parseFragmentedMedia(bytes:Uint8Array,init:FragmentedInit,streamOffset=0):FragmentedSample[]{
 if(!Number.isSafeInteger(streamOffset)||streamOffset<0)reject('invalid stream offset');
 safe(streamOffset+bytes.byteLength,'stream byte range overflow');
 const r=new Reader(bytes),top=r.boxes(),data=top.filter(b=>b.type==='mdat').map(b=>({start:streamOffset+b.body,end:streamOffset+b.end}));
 const inMediaData=(offset:number,end:number)=>{let l=0,h=data.length;while(l<h){const m=(l+h)>>>1;if(data[m].start<=offset)l=m+1;else h=m;}return l>0&&end<=data[l-1].end;};
 const samples:FragmentedSample[]=[];if(!top.some(b=>b.type==='moof'))reject('no movie fragment');
 for(const moof of top.filter(b=>b.type==='moof')){
  const trafs=r.kids(moof).filter(b=>b.type==='traf');if(!trafs.length)reject('fragment has no tracks');
  const seen=new Set<number>();
  for(const traf of trafs){
   const child=r.kids(traf),tfhd=r.one(child,'tfhd')!,h=r.full(tfhd);if(h.version!==0||h.flags&~0x03003b)reject('unsupported tfhd flags');
   let p=h.p;const id=r.u32(p,tfhd.end);p+=4;
   const track=init.tracks.get(id);if(!track||seen.has(id))reject('unknown or repeated fragment track');seen.add(id);
   let base:number;if(h.flags&1){base=r.u64(p,tfhd.end);p+=8;}else if(h.flags&0x20000)base=safe(streamOffset+moof.start,'base offset overflow');else reject('implicit base-data-offset not admitted');
   if(h.flags&2){if(r.u32(p,tfhd.end)!==track.defaultDescription)reject('sample description changed');p+=4;}
   let dur=track.defaultDuration,size=track.defaultSize,flags=track.defaultFlags;
   if(h.flags&8){dur=r.u32(p,tfhd.end);p+=4;}if(h.flags&16){size=r.u32(p,tfhd.end);p+=4;}if(h.flags&32){flags=r.u32(p,tfhd.end);p+=4;}
   if(p!==tfhd.end)reject('trailing tfhd fields');
   const tfdt=r.one(child,'tfdt')!,d=r.full(tfdt);if(d.version>1||d.flags!==0)reject('unsupported tfdt');let decode=d.version===1?r.u64(d.p,tfdt.end):r.u32(d.p,tfdt.end);
   if(d.p+(d.version===1?8:4)!==tfdt.end)reject('trailing decode time bytes');
   if(child.some(b=>['senc','saiz','saio','subs','sbgp','sgpd'].includes(b.type)))reject('unsupported auxiliary sample table');
   let cursor:number|undefined;
   const runs=child.filter(b=>b.type==='trun');if(!runs.length)reject('fragment has no sample run');
   for(const trun of runs){
    const t=r.full(trun);if(t.version>1||t.flags&~0x000f05||(t.flags&4)&&(t.flags&0x400))reject('unsupported trun flags');
    let q=t.p,count=r.u32(q,trun.end);q+=4;if(count>MAX_SAMPLES-samples.length)reject('sample count budget');
    if(h.flags&0x10000&&count!==0)reject('duration-empty fragment with samples');
    if(t.flags&1){cursor=safe(base+r.i32(q,trun.end),'run data offset overflow');q+=4;}else if(cursor===undefined)cursor=base;
    let firstFlags:number|undefined;if(t.flags&4){firstFlags=r.u32(q,trun.end);q+=4;}
    for(let k=0;k<count;k++){
     const duration=t.flags&0x100?r.u32(q,trun.end):dur;if(t.flags&0x100)q+=4;
     const sampleSize=t.flags&0x200?r.u32(q,trun.end):size;if(t.flags&0x200)q+=4;
     const sf=t.flags&0x400?r.u32(q,trun.end):k===0&&firstFlags!==undefined?firstFlags:flags;if(t.flags&0x400)q+=4;
     const composition=t.flags&0x800?(t.version===1?r.i32(q,trun.end):r.u32(q,trun.end)):0;if(t.flags&0x800)q+=4;
     if(!duration||!sampleSize)reject('nonpositive duration or sample size');
     const offset=cursor!,end=safe(offset+sampleSize,'sample byte range overflow');if(!inMediaData(offset,end))reject('sample lies outside mdat');
     samples.push(Object.freeze({trackId:id,dts:decode,pts:safe(decode+composition,'presentation timestamp overflow'),duration,size:sampleSize,offset,keyframe:!(sf&0x10000)}));
     cursor=end;decode=safe(decode+duration,'decode timestamp overflow');
    }if(q!==trun.end)reject('trailing or truncated run table');
   }
  }
 }
 const sorted=[...samples].sort((a,b)=>a.offset-b.offset);for(let i=1;i<sorted.length;i++)if(sorted[i].offset<sorted[i-1].offset+sorted[i-1].size)reject('overlapping sample byte ranges');
 return samples;
}
