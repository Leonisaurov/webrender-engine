/** Strict, platform-independent VOD manifest subset for muxed AVC/AAC-LC fMP4.
 * Declared durations are approximate selection metadata, never sample clocks.
 * Only explicit relative resources are admitted; no templates, encryption,
 * discontinuities, entities, external tracks or live updates. Explicit
 * non-overlapping byte ranges are supported; implicit offsets are refused.
 */
import {parseHlsByteRange,parseDashByteRange,type HttpByteRange} from './portable-media-byte-range.ts';
export type ManifestSegment=Readonly<{uri:string;durationUs:number;range?:HttpByteRange}>;
export type ManifestRendition=Readonly<{id:string;bandwidth:number;width:number;height:number;codec:string;init:string;initRange?:HttpByteRange;segments:readonly ManifestSegment[]}>;
export type ManifestMaster=Readonly<{id:string;bandwidth:number;width:number;height:number;codec:string;playlist:string}>;
const LIMIT=256*1024,MAX_SEGMENTS=4096,MAX_RENDITIONS=8;
const bad=(s:string):never=>{throw new RangeError('Portable manifest: '+s);};
function check(b:unknown,s:string):asserts b{if(!b)bad(s);}
function bounded(s:string){check(s.length<=LIMIT&&!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(s),'text size or control character');return s;}
function uri(base:string,path:string){check(path.length<=512&&/^[A-Za-z0-9_~-][A-Za-z0-9_.~/-]*$/.test(path)&&path.split('/').every(p=>p&&p!=='.'&&p!=='..'),'unsupported relative URI');const b=new URL(base),u=new URL(path,b);check(['http:','https:'].includes(b.protocol)&&!b.username&&!b.password&&!b.hash&&u.origin===b.origin,'invalid base URI');return u.href;}
function integer(s:string|undefined,max=Number.MAX_SAFE_INTEGER){check(s!==undefined&&/^\d+$/.test(s),'invalid integer');const n=Number(s);check(Number.isSafeInteger(n)&&n>0&&n<=max,'integer range');return n;}
function seconds(s:string){check(/^\d+(?:\.\d{1,6})?$/.test(s),'invalid duration');const n=Math.round(Number(s)*1e6);check(Number.isSafeInteger(n)&&n>0&&n<=2e6,'segment duration range');return n;}
function codec(s:string|undefined){check(s!==undefined&&/^avc1\.[0-9a-fA-F]{6},\s*mp4a\.40\.2$/.test(s),'unsupported codec list');return s.split(',')[0].toLowerCase();}
function attributes(s:string){const a:Record<string,string>=Object.create(null);let p=0;while(p<s.length){const m=/^([A-Z0-9-]+)=("[^"\r\n]*"|[^,"\r\n]+)(,|$)/.exec(s.slice(p));check(m&&!Object.hasOwn(a,m[1]),'malformed or repeated attribute');a[m[1]]=m[2].startsWith('"')?m[2].slice(1,-1):m[2];p+=m[0].length;check(!(p===s.length&&m[3]),'trailing attribute separator');}return a;}
function keys(a:Record<string,string>,allowed:string[]){check(Object.keys(a).every(k=>allowed.includes(k)),'unsupported attribute');}
function lines(s:string){const l=bounded(s).split(/\r?\n/).filter(Boolean);check(l.shift()==='#EXTM3U','not HLS');check(l.length<=MAX_SEGMENTS*3+32,'line budget');return l;}
function validateResources(init:string,initRange:HttpByteRange|undefined,segments:readonly ManifestSegment[]){
 const byUri=new Map<string,(HttpByteRange|undefined)[]>();
 for(const x of [{uri:init,range:initRange},...segments]){
  const a=byUri.get(x.uri)??[];a.push(x.range);byUri.set(x.uri,a);
 }
 for(const [,ranges] of byUri){if(ranges.length===1)continue;check(ranges.every(Boolean),'duplicate full resource or mixed full/range URI');
  const sorted=(ranges as HttpByteRange[]).slice().sort((a,b)=>a.start-b.start);
  for(let i=1;i<sorted.length;i++)check(sorted[i].start>sorted[i-1].end,'overlapping byte ranges');
 }
}
export function parseHlsMaster(source:string,base:string):ManifestMaster[]{
 const l=lines(source),out:ManifestMaster[]=[];let v=false,independent=false;
 for(let i=0;i<l.length;i++){const line=l[i];if(line==='#EXT-X-VERSION:7'&&!v){v=true;continue;}if(line==='#EXT-X-INDEPENDENT-SEGMENTS'&&!independent){independent=true;continue;}
 check(line.startsWith('#EXT-X-STREAM-INF:')&&i+1<l.length,'unsupported HLS master tag');const a=attributes(line.slice(18));keys(a,['BANDWIDTH','RESOLUTION','CODECS']);const r=/^(\d+)x(\d+)$/.exec(a.RESOLUTION??'');check(r,'resolution');const playlist=uri(base,l[++i]);check(!out.some(x=>x.playlist===playlist),'repeated playlist');out.push({id:playlist,playlist,bandwidth:integer(a.BANDWIDTH),width:integer(r[1],4096),height:integer(r[2],4096),codec:codec(a.CODECS)});check(out.length<=MAX_RENDITIONS,'rendition budget');
 }
 check(v&&independent&&out.length>0,'master version/independence required');return out;
}
export function parseHlsMedia(source:string,master:ManifestMaster):ManifestRendition{
 const l=lines(source),segments:ManifestSegment[]=[];let init='',initRange:HttpByteRange|undefined,version=false,target=0,sequence=false,vod=false,independent=false,end=false;
 for(let i=0;i<l.length;i++){const line=l[i];check(!end,'content after ENDLIST');
 if(line==='#EXT-X-VERSION:7'&&!version){version=true;continue;}if(line.startsWith('#EXT-X-TARGETDURATION:')&&!target){target=integer(line.slice(22),2);continue;}
 if(line==='#EXT-X-MEDIA-SEQUENCE:0'&&!sequence){sequence=true;continue;}if(line==='#EXT-X-PLAYLIST-TYPE:VOD'&&!vod){vod=true;continue;}if(line==='#EXT-X-INDEPENDENT-SEGMENTS'&&!independent){independent=true;continue;}
 if(line.startsWith('#EXT-X-MAP:')&&!init&&!segments.length){const a=attributes(line.slice(11));keys(a,['URI','BYTERANGE']);check(a.URI,'missing MAP URI');init=uri(master.playlist,a.URI);if(a.BYTERANGE!==undefined)initRange=parseHlsByteRange(a.BYTERANGE);continue;}
 if(line==='#EXT-X-ENDLIST'){end=true;continue;}
 const m=/^#EXTINF:(\d+(?:\.\d{1,6})?),[^\r\n]*$/.exec(line);check(m&&i+1<l.length&&init&&target,'unsupported HLS media tag');const durationUs=seconds(m[1]);check(Math.round(durationUs/1e6)<=target,'target duration mismatch');let range:HttpByteRange|undefined;if(l[i+1].startsWith('#EXT-X-BYTERANGE:')){range=parseHlsByteRange(l[++i].slice(17));check(i+1<l.length,'missing byte-range URI');}const resource=uri(master.playlist,l[++i]);segments.push({uri:resource,durationUs,...(range?{range}:{})});check(segments.length<=MAX_SEGMENTS,'segment budget');
 }
 check(version&&target&&sequence&&vod&&end&&segments.length>0,'incomplete VOD playlist');validateResources(init,initRange,segments);return {id:master.id,bandwidth:master.bandwidth,width:master.width,height:master.height,codec:master.codec,init,...(initRange?{initRange}:{}),segments};
}
type X={name:string;a:Record<string,string>;children:X[]};
/** Tiny deliberately restricted XML tokenizer: no entities, DTD, comments,
 * namespaces other than MPD default, text nodes, or processing instructions. */
function xml(source:string){
 let s=bounded(source).trim();if(s.startsWith('<?xml version="1.0" encoding="UTF-8"?>'))s=s.slice(38).trim();
 check(!/[&]/.test(s)&&!s.includes('<!')&&!s.includes('<?'),'XML entities/declarations forbidden');
 const root:X={name:'root',a:{},children:[]},stack=[root];let p=0,n=0;
 while(p<s.length){const space=/^\s+/.exec(s.slice(p));if(space){p+=space[0].length;continue;}
 const m=/^<(\/?)([A-Za-z][A-Za-z0-9]*)([^<>]*?)(\/?)>/.exec(s.slice(p));check(m&&++n<MAX_SEGMENTS*MAX_RENDITIONS*4+100,'invalid XML or token budget');p+=m[0].length;
 if(m[1]){check(!m[3].trim()&&!m[4]&&stack.length>1&&stack.at(-1)!.name===m[2],'unbalanced XML');stack.pop();continue;}
 const a:Record<string,string>=Object.create(null);let attrs=m[3];while(attrs.trim()){const v=/^\s+([A-Za-z][A-Za-z0-9]*)="([^"]*)"/.exec(attrs);check(v&&!Object.hasOwn(a,v[1]),'invalid XML attribute');a[v[1]]=v[2];attrs=attrs.slice(v[0].length);}
 const child:X={name:m[2],a,children:[]};stack.at(-1)!.children.push(child);if(!m[4]){stack.push(child);check(stack.length<=9,'XML nesting budget');}
 }
 check(stack.length===1&&root.children.length===1,'incomplete XML');return root.children[0];
}
function only(x:X,name:string){check(x.children.length===1&&x.children[0].name===name,'expected '+name);return x.children[0];}
function none(x:X){check(!x.children.length,'unexpected nested element');}
export function parseDashManifest(source:string,base:string):ManifestRendition[]{
 const mpd=xml(source);check(mpd.name==='MPD','not MPD');keys(mpd.a,['xmlns','type','mediaPresentationDuration','minBufferTime','profiles']);check(mpd.a.xmlns==='urn:mpeg:dash:schema:mpd:2011'&&mpd.a.type==='static'&&mpd.a.profiles==='urn:mpeg:dash:profile:isoff-main:2011','unsupported MPD profile');
 const d=/^PT(\d+(?:\.\d{1,6})?)S$/.exec(mpd.a.mediaPresentationDuration??'');check(d,'MPD duration');const total=Math.round(Number(d[1])*1e6);check(Number.isSafeInteger(total)&&total>0&&total<=MAX_SEGMENTS*2e6,'MPD duration range');
 const period=only(mpd,'Period');keys(period.a,['start']);check(period.a.start==='PT0S','unsupported period origin');
 const adaptation=only(period,'AdaptationSet');keys(adaptation.a,['mimeType','segmentAlignment','codecs']);check(adaptation.a.mimeType==='video/mp4'&&adaptation.a.segmentAlignment==='true','unsupported adaptation');
 const c=codec(adaptation.a.codecs),out:ManifestRendition[]=[];
 for(const rep of adaptation.children){check(rep.name==='Representation','unsupported adaptation child');keys(rep.a,['id','bandwidth','width','height']);check(rep.a.id&&!out.some(r=>r.id===rep.a.id),'invalid representation id');const list=only(rep,'SegmentList');keys(list.a,['timescale']);const scale=integer(list.a.timescale,1000000);
 const [timeline,initial,...urls]=list.children;check(timeline?.name==='SegmentTimeline'&&initial?.name==='Initialization'&&urls.length>0&&urls.length<=MAX_SEGMENTS,'SegmentList structure');keys(timeline.a,[]);keys(initial.a,['sourceURL','range']);none(initial);check(initial.a.sourceURL,'missing initialization');
 const durations:number[]=[];for(const s of timeline.children){check(s.name==='S','unsupported timeline entry');keys(s.a,['d','r']);none(s);const dur=integer(s.a.d),repeat=s.a.r===undefined?0:integer(s.a.r,MAX_SEGMENTS);const us=dur*1e6/scale;check(Number.isSafeInteger(us)&&us>0&&us<=2e6&&durations.length+repeat+1<=MAX_SEGMENTS,'timeline budget');for(let i=0;i<=repeat;i++)durations.push(us);}
 check(durations.length===urls.length&&Math.abs(durations.reduce((a,b)=>a+b,0)-total)<=1,'MPD duration mismatch');
 const segments=urls.map((s,i)=>{check(s.name==='SegmentURL','unsupported segment element');keys(s.a,['media','mediaRange']);none(s);check(s.a.media,'missing media URI');const range=s.a.mediaRange===undefined?undefined:parseDashByteRange(s.a.mediaRange);return {uri:uri(base,s.a.media),durationUs:durations[i],...(range?{range}:{})};});
 const init=uri(base,initial.a.sourceURL),initRange=initial.a.range===undefined?undefined:parseDashByteRange(initial.a.range);validateResources(init,initRange,segments);
 out.push({id:rep.a.id,bandwidth:integer(rep.a.bandwidth),width:integer(rep.a.width,4096),height:integer(rep.a.height,4096),codec:c,init,...(initRange?{initRange}:{}),segments});check(out.length<=MAX_RENDITIONS,'rendition budget');
 }return validateManifestAlignment(out);
}
export function validateManifestAlignment(r:ManifestRendition[]){
 check(r.length>0&&r.length<=MAX_RENDITIONS,'rendition count');
 const first=r[0];for(const x of r){check(x.codec===first.codec&&x.segments.length===first.segments.length&&x.segments.every((s,i)=>s.durationUs===first.segments[i].durationUs),'misaligned representations');}
 return r.sort((a,b)=>a.bandwidth-b.bandwidth);
}
