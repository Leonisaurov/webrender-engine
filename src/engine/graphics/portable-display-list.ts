/**
 * Experimental AGDL/1 wire contract; not selected by the production renderer.
 * Little-endian u32 words, with IEEE-754 binary32 geometry. No native objects.
 */
export const AGDL = Object.freeze({
  magic: 0x4c444741, version: 1, headerWords: 8, maxBytes: 1_048_576,
  maxRecords: 10_000, maxResources: 1024, maxDepth: 128,
  maxSegments: 4096, maxTotalSegments: 16_384, maxDimension: 4096,
  maxPixels: 8_388_608, coordinate: 1_000_000,
});
export const Op = Object.freeze({ Define: 1, Release: 2, Clear: 3, Rect: 4, Fill: 5, Clip: 6, Save: 7, Restore: 8, Surface: 9, Image: 10, LinearGradient: 11, SurfacePattern: 12, Stroke: 13 });
/** V2 is opt-in. V1 bytes and decoder remain unchanged. All coordinates in
 * V2 are binary64; resource scopes are local to each frame. */
export const AGDL2 = Object.freeze({ version: 2, maxSurfaceDepth: 8, maxTotalSurfaces: 256,
  maxSurfacePixels: 8_388_608, maxTotalResources: 1024, maxStops: 256 });
const verbs = ['M', 'L', 'Q', 'C', 'Z'] as const;
type Verb = typeof verbs[number];
const counts = [2, 2, 4, 6, 0];
export type Segment = readonly [Verb, ...number[]];
export type Matrix = readonly [number, number, number, number, number, number];
export type Rect = readonly [number, number, number, number];
export const identity: Matrix = Object.freeze([1, 0, 0, 1, 0, 0]);
export type Cmd =
  | { op: 'define'; id: number; generation: number; argb: number }
  | { op: 'release'; id: number; generation: number }
  | { op: 'clear'; rect: Rect; matrix: Matrix }
  | { op: 'rect'; id: number; generation: number; rect: Rect; matrix: Matrix }
  | { op: 'fill'; id: number; generation: number; rule: 'nonzero' | 'evenodd'; segments: readonly Segment[] }
  | { op: 'stroke'; id:number; generation:number; width:number; cap:'butt'|'round'|'square'; join:'miter'|'round'|'bevel'; miterLimit:number; dashOffset:number; dash:readonly number[]; segments:readonly Segment[] }
  | { op: 'clip'; rule: 'nonzero' | 'evenodd'; segments: readonly Segment[] }
  | { op: 'save' | 'restore' };
export type Frame = { generation: number; width: number; height: number; commands: readonly Cmd[] };
export type CmdV2 = Cmd
  | { op: 'surface'; id: number; generation: number; frame: FrameV2 }
  | { op: 'gradient'; id: number; generation: number; args: readonly [number,number,number,number]; stops: readonly { offset: number; argb: number }[] }
  | { op: 'pattern'; id:number; generation:number; sourceId:number; sourceGeneration:number; repetition:'repeat'|'repeat-x'|'repeat-y'|'no-repeat'; matrix:Matrix }
  | { op: 'image'; id: number; generation: number; source: Rect; dest: Rect; matrix: Matrix; alpha: number; smooth: boolean; quality: 'low'|'medium'|'high' };
export type FrameV2 = { generation: number; width: number; height: number; commands: readonly CmdV2[] };
const fail = (message: string): never => { throw new RangeError('AGDL: ' + message); };
function integer(n: number, min: number, max: number): number {
  if (!Number.isInteger(n) || n < min || n > max) fail('integer out of range');
  return n;
}
function geometry(n: number, version: 1|2 = 1): number {
  if (!Number.isFinite(n) || Math.abs(n) > AGDL.coordinate) fail('non-finite or excessive geometry');
  return version === 1 ? Math.fround(n) : n;
}
function frameHeader(generation: number, width: number, height: number) {
  integer(generation, 1, 0x7fffffff);
  integer(width, 1, AGDL.maxDimension); integer(height, 1, AGDL.maxDimension);
  if (width * height > AGDL.maxPixels) fail('surface pixel budget');
}
function rectBounds(r: Rect, m: Matrix, version: 1|2 = 1): void {
  if (r[2] < 0 || r[3] < 0) fail('negative rectangle');
  for (const x of [r[0], r[0] + r[2]]) for (const y of [r[1], r[1] + r[3]]) {
    geometry(m[0] * x + m[2] * y + m[4], version); geometry(m[1] * x + m[3] * y + m[5], version);
  }
}
function ruleWord(rule: 'nonzero' | 'evenodd') {
  if (rule !== 'nonzero' && rule !== 'evenodd') fail('fill rule');
  return rule === 'evenodd' ? 1 : 0;
}
function decodeRule(n: number): 'nonzero' | 'evenodd' {
  if (n > 1) fail('fill rule');
  return n === 1 ? 'evenodd' : 'nonzero';
}
function ref(id: number, gen: number, generation: number): void {
  integer(id, 1, AGDL.maxResources);
  if (gen !== generation) fail('stale resource generation');
}
/** Encoder uses a bounded caller-owned scratch; the result owns its bytes. */
export function encode(frame: Frame, scratch?: Uint8Array): Uint8Array { return encodeVersion(frame,1,scratch); }
export function encodeV2(frame: FrameV2, scratch?: Uint8Array): Uint8Array { return encodeVersion(frame,2,scratch); }
function encodeVersion(frame:FrameV2,version:1|2,scratch?:Uint8Array):Uint8Array {
  if (scratch && (!(scratch.buffer instanceof ArrayBuffer) || scratch.byteLength > AGDL.maxBytes ||
      scratch.byteLength < 32 || scratch.byteLength % 4)) fail('scratch capacity');
  const bytes=scratch??new Uint8Array(AGDL.maxBytes);
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  let cursor=0,records=0,surfaces=0,pixels=0,resources=0;
  const active=new Set<FrameV2>();
  const capacity=(words:number)=>{if(cursor+words>bytes.byteLength/4)fail('frame capacity');};
  const u=(n:number)=>{capacity(1);view.setUint32(cursor++*4,integer(n,0,0xffffffff),true);};
  const f=(n:number)=>{const value=geometry(n,version);capacity(version===1?1:2);if(version===1){view.setFloat32(cursor++*4,value,true);}else{view.setFloat64(cursor*4,value,true);cursor+=2;}};
  const path=(segments:readonly Segment[])=>{
    integer(segments.length,1,AGDL.maxSegments);u(segments.length);
    for(const s of segments){
      const v=verbs.indexOf(s[0]);if(v<0||s.length!==counts[v]+1)fail('path segment arity');u(v);
      for(let i=0;i<6;i++)f(i<counts[v]?s[i+1] as number:0);
    }
  };
  const writeFrame=(frame:FrameV2,depth:number)=>{
    frameHeader(frame.generation,frame.width,frame.height);integer(frame.commands.length,0,AGDL.maxRecords);
    if(active.has(frame))fail('cyclic surface definition');active.add(frame);
    records+=frame.commands.length;pixels+=frame.width*frame.height;surfaces++;
    if(version===2&&(records>AGDL.maxRecords||pixels>AGDL2.maxSurfacePixels||surfaces>AGDL2.maxTotalSurfaces||depth>AGDL2.maxSurfaceDepth))fail('aggregate surface budget');
    const headerStart=cursor;capacity(AGDL.headerWords);cursor+=AGDL.headerWords;
    for(const c of frame.commands){
      const start=cursor;
      switch(c.op){
        case 'define':u(Op.Define);u(0);u(c.id);u(c.generation);u(c.argb);resources++;break;
        case 'release':u(Op.Release);u(0);u(c.id);u(c.generation);break;
        case 'clear':case 'rect':
          u(c.op==='clear'?Op.Clear:Op.Rect);u(0);if(c.op==='rect'){u(c.id);u(c.generation);}
          if(c.rect.length!==4||c.matrix.length!==6)fail('rectangle/matrix arity');
          for(const n of c.rect)f(n);for(const n of c.matrix)f(n);break;
        case 'fill':case 'clip':
          u(c.op==='fill'?Op.Fill:Op.Clip);u(0);if(c.op==='fill'){u(c.id);u(c.generation);}u(ruleWord(c.rule));path(c.segments);break;
        case 'stroke':
          u(Op.Stroke);u(0);u(c.id);u(c.generation);f(c.width);
          {const cap=['butt','round','square'].indexOf(c.cap),join=['miter','round','bevel'].indexOf(c.join);
          if(cap<0||join<0)fail('stroke cap/join');u(cap);u(join);f(c.miterLimit);f(c.dashOffset);
          integer(c.dash.length,0,256);u(c.dash.length);for(const d of c.dash){if(d<0)fail('negative stroke dash');f(d);}}
          path(c.segments);break;
        case 'save':case 'restore':u(c.op==='save'?Op.Save:Op.Restore);u(0);break;
        case 'surface':
          if(version!==2)fail('surface requires version 2');
          if(c.frame.generation!==frame.generation)fail('stale nested generation');
          u(Op.Surface);u(0);u(c.id);u(c.generation);u(c.frame.width);u(c.frame.height);
          writeFrame(c.frame,depth+1);resources++;break;
        case 'gradient':
          if(version!==2)fail('gradient requires version 2');
          u(Op.LinearGradient);u(0);u(c.id);u(c.generation);
          if(c.args.length!==4)fail('linear gradient arity');for(const n of c.args)f(n);
          integer(c.stops.length,1,AGDL2.maxStops);u(c.stops.length);for(const stop of c.stops){f(stop.offset);u(stop.argb);}resources++;break;
        case 'pattern':
          if(version!==2)fail('pattern requires version 2');u(Op.SurfacePattern);u(0);u(c.id);u(c.generation);u(c.sourceId);u(c.sourceGeneration);
          {const q=['repeat','repeat-x','repeat-y','no-repeat'].indexOf(c.repetition);if(q<0)fail('pattern repetition');u(q);}
          if(c.matrix.length!==6)fail('pattern matrix arity');for(const n of c.matrix)f(n);resources++;break;
        case 'image':
          if(version!==2)fail('image requires version 2');
          u(Op.Image);u(0);u(c.id);u(c.generation);
          if(c.source.length!==4||c.dest.length!==4||c.matrix.length!==6)fail('image geometry arity');
          for(const n of c.source)f(n);for(const n of c.dest)f(n);for(const n of c.matrix)f(n);
          f(c.alpha);if(typeof c.smooth!=='boolean')fail('image smoothing state');u(c.smooth?1:0);
          {const q=['low','medium','high'].indexOf(c.quality);if(q<0)fail('image smoothing quality');u(q);}break;
        default:fail('unknown operation');
      }
      if(version===2&&resources>AGDL2.maxTotalResources)fail('aggregate resource budget');
      view.setUint32((start+1)*4,cursor-start-2,true);
    }
    const header=[AGDL.magic,version,cursor-headerStart,frame.commands.length,frame.generation,frame.width,frame.height,0];
    header.forEach((n,i)=>view.setUint32((headerStart+i)*4,n,true));
    active.delete(frame);
  };
  writeFrame(frame,0);
  const owned=bytes.slice(0,cursor*4);
  if(version===1)decode(owned,frame.generation,frame.width,frame.height);
  else decodeV2(owned,frame.generation,frame.width,frame.height);
  return owned;
}
/** Both readers fully validate before any backend draws; V1 rejects V2. */
export function decode(bytes:Uint8Array,generation:number,width:number,height:number):Frame {
  return decodeVersion(bytes,generation,width,height,1) as Frame;
}
export function decodeV2(bytes:Uint8Array,generation:number,width:number,height:number):FrameV2 {
  return decodeVersion(bytes,generation,width,height,2);
}
function decodeVersion(bytes:Uint8Array,generation:number,width:number,height:number,version:1|2):FrameV2 {
  frameHeader(generation,width,height);
  if(!(bytes instanceof Uint8Array)||!(bytes.buffer instanceof ArrayBuffer)||bytes.byteLength<32||bytes.byteLength>AGDL.maxBytes||bytes.byteLength%4!==0)fail('invalid frame size');
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),end=bytes.byteLength/4;
  const at=(i:number)=>v.getUint32(i*4,true);
  let totalRecords=0,totalSegments=0,totalSurfaces=0,totalPixels=0,totalResources=0;
  const readFrame=(start:number,finish:number,generation:number,width:number,height:number,surfaceDepth:number):FrameV2=>{
    frameHeader(generation,width,height);
    if(finish-start<AGDL.headerWords||at(start)!==AGDL.magic||at(start+1)!==version||at(start+2)!==finish-start||
       at(start+7)!==0||at(start+4)!==generation||at(start+5)!==width||at(start+6)!==height)fail('header or surface generation mismatch');
    const count=integer(at(start+3),0,AGDL.maxRecords);totalRecords+=count;totalSurfaces++;totalPixels+=width*height;
    if(version===2&&(totalRecords>AGDL.maxRecords||totalSurfaces>AGDL2.maxTotalSurfaces||totalPixels>AGDL2.maxSurfacePixels||surfaceDepth>AGDL2.maxSurfaceDepth))fail('aggregate surface budget');
    let cursor=start+AGDL.headerWords,limit=finish,depth=0;
    const commands:CmdV2[]=[],live=new Map<number,{kind:'paint'|'surface';width?:number;height?:number;sourceId?:number}>(),seen=new Set<number>(),patternRefs=new Map<number,number>();
    const u=()=>{if(cursor>=limit)fail('truncated record');return at(cursor++);};
    const f=()=>{const words=version===1?1:2;if(cursor+words>limit)fail('truncated geometry');const n=version===1?v.getFloat32(cursor*4,true):v.getFloat64(cursor*4,true);cursor+=words;return geometry(n,version);};
    const resource=(kind:'paint'|'surface'|'any'|'new')=>{
      const id=u(),gen=u();ref(id,gen,generation);
      if(kind==='new'){if(seen.has(id))fail('duplicate resource');}
      else{const r=live.get(id);if(!r)fail('released/undefined resource');if(kind!=='any'&&r!.kind!==kind)fail('wrong resource kind');}
      return {id,generation:gen};
    };
    const define=(r:{id:number},entry:{kind:'paint'|'surface';width?:number;height?:number;sourceId?:number})=>{
      if(version===2&&++totalResources>AGDL2.maxTotalResources)fail('aggregate resource budget');
      seen.add(r.id);live.set(r.id,entry);
    };
    const readPath=():Segment[]=>{
      const n=integer(u(),1,AGDL.maxSegments);totalSegments+=n;
      const stride=version===1?7:13;
      if(totalSegments>AGDL.maxTotalSegments||limit-cursor!==n*stride)fail('path budget or length');
      const segments:Segment[]=[];
      for(let i=0;i<n;i++){
        const verb=integer(u(),0,verbs.length-1);if(i===0&&verb!==0)fail('path must start with move');
        const values:number[]=[];for(let j=0;j<6;j++){
          if(j<counts[verb])values.push(f());else{if(u()!==0||version===2&&u()!==0)fail('reserved path word');}
        }
        segments.push([verbs[verb],...values]);
      }
      return segments;
    };
    for(let i=0;i<count;i++){
      limit=finish;const op=u(),length=u();if(length>finish-cursor)fail('record length exceeds frame');limit=cursor+length;
      switch(op){
        case Op.Define:{const r=resource('new'),argb=u();if((argb>>>24)!==255)fail('non-opaque color');define(r,{kind:'paint'});commands.push({op:'define',...r,argb});break;}
        case Op.Release:{const r=resource('any');if(version===2&&(patternRefs.get(r.id)??0)>0)fail('surface release before dependent pattern');const dependency=live.get(r.id)?.sourceId;if(dependency!==undefined){const n=(patternRefs.get(dependency)??0)-1;if(n<=0)patternRefs.delete(dependency);else patternRefs.set(dependency,n);}live.delete(r.id);commands.push({op:'release',...r});break;}
        case Op.Clear:case Op.Rect:{const r=op===Op.Rect?resource('paint'):null;
          const rect:Rect=[f(),f(),f(),f()],matrix:Matrix=[f(),f(),f(),f(),f(),f()];rectBounds(rect,matrix,version);
          commands.push(r?{op:'rect',...r,rect,matrix}:{op:'clear',rect,matrix});break;}
        case Op.Fill:case Op.Clip:{const r=op===Op.Fill?resource('paint'):null,rule=decodeRule(u()),segments=readPath();
          commands.push(r?{op:'fill',...r,rule,segments}:{op:'clip',rule,segments});break;}
        case Op.Stroke:{const r=resource('paint'),width=f(),cap=['butt','round','square'][integer(u(),0,2)] as 'butt'|'round'|'square',
          join=['miter','round','bevel'][integer(u(),0,2)] as 'miter'|'round'|'bevel',miterLimit=f(),dashOffset=f(),dashCount=integer(u(),0,256);
          const dash=Array.from({length:dashCount},()=>f());if(width<=0||miterLimit<=0||dash.some(d=>d<0))fail('invalid stroke state');
          commands.push({op:'stroke',...r,width,cap,join,miterLimit,dashOffset,dash,segments:readPath()});break;}
        case Op.Save:if(++depth>AGDL.maxDepth)fail('save depth');commands.push({op:'save'});break;
        case Op.Restore:if(--depth<0)fail('restore underflow');commands.push({op:'restore'});break;
        case Op.Surface:{
          if(version!==2)fail('unknown opcode');const r=resource('new'),w=u(),h=u();
          const frame=readFrame(cursor,limit,generation,w,h,surfaceDepth+1);cursor=limit;define(r,{kind:'surface',width:w,height:h});
          commands.push({op:'surface',...r,frame});break;}
        case Op.LinearGradient:{
          if(version!==2)fail('unknown opcode');const r=resource('new'),args=[f(),f(),f(),f()] as const,n=integer(u(),1,AGDL2.maxStops);
          const stops:{offset:number;argb:number}[]=[];let prior=-1;
          for(let j=0;j<n;j++){const offset=f(),argb=u();if(offset<0||offset>1||offset<prior||(argb>>>24)!==255)fail('invalid gradient stop');stops.push({offset,argb});prior=offset;}
          define(r,{kind:'paint'});commands.push({op:'gradient',...r,args,stops});break;}
        case Op.SurfacePattern:{
          if(version!==2)fail('unknown opcode');const r=resource('new'),source=resource('surface');
          const repetition=(['repeat','repeat-x','repeat-y','no-repeat'] as const)[integer(u(),0,3)],matrix:Matrix=[f(),f(),f(),f(),f(),f()];
          define(r,{kind:'paint',sourceId:source.id});patternRefs.set(source.id,(patternRefs.get(source.id)??0)+1);commands.push({op:'pattern',...r,sourceId:source.id,sourceGeneration:source.generation,repetition,matrix});break;}
        case Op.Image:{
          if(version!==2)fail('unknown opcode');const r=resource('surface'),s=live.get(r.id)!;
          const source:Rect=[f(),f(),f(),f()],dest:Rect=[f(),f(),f(),f()],matrix:Matrix=[f(),f(),f(),f(),f(),f()];
          const alpha=f(),smooth=integer(u(),0,1)===1,quality=(['low','medium','high'] as const)[integer(u(),0,2)];
          if(source[0]<0||source[1]<0||source[2]<=0||source[3]<=0||source[0]+source[2]>s.width!||source[1]+source[3]>s.height!||dest[2]<=0||dest[3]<=0||alpha<0||alpha>1)fail('invalid image geometry or alpha');
          rectBounds(dest,matrix,version);commands.push({op:'image',...r,source,dest,matrix,alpha,smooth,quality});break;}
        default:fail('unknown opcode');
      }
      if(cursor!==limit)fail('unexpected record payload');
    }
    if(cursor!==finish||depth!==0||version===2&&live.size!==0)fail('trailing data, unbalanced state or live resources');
    return {generation,width,height,commands};
  };
  return readFrame(0,end,generation,width,height,0);
}
