import { AGDL, AGDL2, encode, encodeV2, identity, type Cmd, type CmdV2, type FrameV2, type Matrix, type Rect, type Segment } from './portable-display-list.ts';

export type Admission = { kind: 'portable'; bytes: Uint8Array } | { kind: 'legacy'; reason: string };
const unsupported = (reason: string): never => { throw new RangeError(reason); };
function opaqueColor(value: unknown): number {
  if (typeof value !== 'string') return unsupported('non-string color');
  let hex: string | undefined;
  if (/^#[0-9a-f]{6}$/i.test(value)) hex = value.slice(1);
  else if (/^#[0-9a-f]{3}$/i.test(value)) hex = value.slice(1).split('').map(x => x + x).join('');
  else {
    const match = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$|^rgba\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*1(?:\.0+)?\s*\)$/i.exec(value);
    if (match) {
      const channels = (match[1] !== undefined ? match.slice(1, 4) : match.slice(4, 7)).map(Number);
      if (channels.every(n => n <= 255)) hex = channels.map(n => n.toString(16).padStart(2, '0')).join('');
    }
  }
  if (!hex) return unsupported('color outside opaque RGB pilot');
  return (0xff000000 + Number.parseInt(hex, 16)) >>> 0;
}
/**
 * Test-only admission of the existing CanvasRecorder's normalized commands.
 * No JSON serialization, no guest-visible API and no partial fallback.
 * Any unrepresented field (including effects/resources) rejects the whole frame.
 */
export function tryEncodeRecorder(
  source: readonly Record<string, unknown>[], generation: number, width: number, height: number,
  scratch?: Uint8Array,
): Admission {
  try {
    if (source.length > AGDL.maxRecords) return unsupported('recorder command budget');
    const commands: Cmd[] = [], colors = new Map<number, number>();
    const colorRef = (raw: unknown) => {
      const argb = opaqueColor(raw);
      let id = colors.get(argb);
      if (id === undefined) {
        id = colors.size + 1;
        if (id > AGDL.maxResources) return unsupported('color resource budget');
        colors.set(argb, id); commands.push({ op: 'define', id, generation, argb });
      }
      return { id, generation };
    };
    const allow = (c: Record<string, unknown>, keys: string[]) => {
      for (const key of Object.keys(c)) if (c[key] !== undefined && !keys.includes(key)) {
        return unsupported('unrepresented field: ' + key);
      }
    };
    const matrix = (c: Record<string, unknown>) => c.transform === undefined ? identity : c.transform as Matrix;
    const rect = (c: Record<string, unknown>): Rect => [c.x, c.y, c.width, c.height] as Rect;
    const rule = (c: Record<string, unknown>): 'nonzero' | 'evenodd' => {
      if (c.fillRule === undefined || c.fillRule === 'nonzero') return 'nonzero';
      if (c.fillRule === 'evenodd') return 'evenodd';
      return unsupported('fill rule');
    };
    const drawing = (c: Record<string, unknown>) => {
      if ((c.alpha !== undefined && c.alpha !== 1) ||
          (c.compositeOperation !== undefined && c.compositeOperation !== 'source-over')) return unsupported('unsupported paint state');
    };
    for (const c of source) {
      switch (c.op) {
        case 'save': case 'restore':
          allow(c, ['op']); commands.push({ op: c.op }); break;
        case 'clear':
          allow(c, ['op', 'x', 'y', 'width', 'height', 'color', 'transform', 'mode']);
          if (c.color !== 'transparent' || (c.mode !== undefined && c.mode !== 'clear')) return unsupported('clear outside bounded transparent pilot');
          commands.push({ op: 'clear', rect: rect(c), matrix: matrix(c) }); break;
        case 'rect':
          allow(c, ['op', 'x', 'y', 'width', 'height', 'color', 'transform', 'alpha', 'compositeOperation']);
          drawing(c); commands.push({ op: 'rect', ...colorRef(c.color), rect: rect(c), matrix: matrix(c) }); break;
        case 'path':
          allow(c, ['op', 'mode', 'segments', 'fillRule', 'color', 'alpha', 'compositeOperation',
            'width', 'lineCap', 'lineJoin', 'lineDash', 'lineDashOffset', 'miterLimit']);
          drawing(c);
          if (c.mode === 'fill') {
            if (c.width !== undefined || c.lineCap !== undefined || c.lineJoin !== undefined ||
                c.lineDash !== undefined || c.lineDashOffset !== undefined || c.miterLimit !== undefined) {
              return unsupported('fill path contains stroke state');
            }
            commands.push({ op: 'fill', ...colorRef(c.color), rule: rule(c), segments: c.segments as Segment[] });
          } else if (c.mode === 'stroke') {
            const caps = ['butt','round','square'], joins = ['miter','round','bevel'];
            const cap = c.lineCap === undefined ? 'butt' : c.lineCap as string;
            const join = c.lineJoin === undefined ? 'miter' : c.lineJoin as string;
            const dash = c.lineDash === undefined ? [] : c.lineDash as number[];
            const width = c.width as number;
            const miterLimit = c.miterLimit === undefined ? 10 : c.miterLimit as number;
            const dashOffset = c.lineDashOffset === undefined ? 0 : c.lineDashOffset as number;
            if (!caps.includes(cap) || !joins.includes(join) || !Array.isArray(dash) || dash.length > 256 ||
                !Number.isFinite(width) || width <= 0 || !Number.isFinite(miterLimit) || miterLimit <= 0 ||
                !Number.isFinite(dashOffset) || dash.some(value => !Number.isFinite(value) || value < 0)) {
              return unsupported('invalid stroke geometry');
            }
            commands.push({ op:'stroke', ...colorRef(c.color), width, cap: cap as 'butt'|'round'|'square',
              join: join as 'miter'|'round'|'bevel', miterLimit, dashOffset, dash,
              segments: c.segments as Segment[] });
          } else return unsupported('unsupported path mode');
          break;
        case 'clip':
          allow(c, ['op', 'segments', 'fillRule']);
          commands.push({ op: 'clip', rule: rule(c), segments: c.segments as Segment[] }); break;
        default: return unsupported('unrepresented operation: ' + String(c.op));
      }
    }
    // Resource ownership ends with the frame; explicit release provides a testable lifetime.
    for (const id of colors.values()) commands.push({ op: 'release', id, generation });
    return { kind: 'portable', bytes: encode({ generation, width, height, commands }, scratch) };
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return { kind: 'legacy', reason: error.message };
  }
}

/** Explicit negotiation; a V1 reader is never sent V2 bytes. No retry as V1
 * on a V2 rejection, because that could hide a missing resource/effect. */
export type PortableCapabilities = { versions: readonly (1|2)[]; nestedSurfaces?: boolean; linearGradients?: boolean; surfacePatterns?: boolean };
export type NegotiatedAdmission = {kind:'portable';version:1|2;bytes:Uint8Array}|{kind:'legacy';reason:string};
export function negotiatePortableRecorder(
  source:readonly Record<string,unknown>[],generation:number,width:number,height:number,
  capabilities:PortableCapabilities,scratch?:Uint8Array,
):NegotiatedAdmission {
  if(capabilities.versions.includes(2)&&capabilities.nestedSurfaces===true&&capabilities.linearGradients===true){
    const result=tryEncodeRecorderV2(source,generation,width,height,capabilities.surfacePatterns===true,scratch);
    return result.kind==='portable'?{...result,version:2}:result;
  }
  if(capabilities.versions.includes(1)){
    const result=tryEncodeRecorder(source,generation,width,height,scratch);
    return result.kind==='portable'?{...result,version:1}:result;
  }
  return {kind:'legacy',reason:'no compatible AGDL version and resource capabilities'};
}
type Snapshot = {width:number;height:number;originClean:boolean;commands:readonly Record<string,unknown>[]};
/** The existing recorder snapshots contain normalized surface-space paths and
 * linear-gradient endpoints. V2 carries them without lossy float32 rounding.
 * This is bounded internal admission, not a public Canvas API implementation. */
function tryEncodeRecorderV2(
  source:readonly Record<string,unknown>[],generation:number,width:number,height:number,patternsAllowed:boolean,scratch?:Uint8Array,
):Admission {
  let totalSourceRecords=0,totalPixels=0,totalSurfaces=0;
  const active=new Set<object>();
  const allow=(c:Record<string,unknown>,keys:string[])=>{
    for(const key of Object.keys(c))if(c[key]!==undefined&&!keys.includes(key))unsupported('unrepresented field: '+key);
  };
  const matrix=(c:Record<string,unknown>)=>c.transform===undefined?identity:c.transform as Matrix;
  const rect=(c:Record<string,unknown>):Rect=>[c.x,c.y,c.width,c.height] as Rect;
  const rule=(c:Record<string,unknown>):'nonzero'|'evenodd'=>{
    if(c.fillRule===undefined||c.fillRule==='nonzero')return 'nonzero';
    if(c.fillRule==='evenodd')return 'evenodd';
    return unsupported('fill rule');
  };
  const drawing=(c:Record<string,unknown>)=>{
    if((c.alpha!==undefined&&c.alpha!==1)||(c.compositeOperation!==undefined&&c.compositeOperation!=='source-over'))unsupported('unsupported paint state');
  };
  const snapshot=(c:Record<string,unknown>,expectedWidth:unknown=c.canvasWidth,expectedHeight:unknown=c.canvasHeight):Snapshot=>{
    const s=c.__sourceSnapshot as Snapshot;
    if(!s||typeof s!=='object'||!Array.isArray(s.commands)||s.originClean!==true)unsupported('unsupported image source or unclean snapshot');
    if(!Number.isInteger(s.width)||!Number.isInteger(s.height)||s.width<1||s.height<1||s.width>AGDL.maxDimension||s.height>AGDL.maxDimension||s.width!==expectedWidth||s.height!==expectedHeight)unsupported('surface dimensions mismatch');
    return s;
  };
  const compile=(list:readonly Record<string,unknown>[],w:number,h:number,depth:number):FrameV2=>{
    totalSourceRecords+=list.length;totalPixels+=w*h;totalSurfaces++;
    if(totalSourceRecords>AGDL.maxRecords||totalPixels>AGDL2.maxSurfacePixels||totalSurfaces>AGDL2.maxTotalSurfaces||depth>AGDL2.maxSurfaceDepth)unsupported('aggregate recorder surface budget');
    if(active.has(list))unsupported('cyclic snapshot');active.add(list);
    const commands:CmdV2[]=[],paintIds=new Map<string,number>(),surfaceIds=new Map<Snapshot,number>(),remaining=new Map<Snapshot,number>(),patternSources=new Set<Snapshot>();
    let nextId=1;
    const id=()=>{if(nextId>AGDL.maxResources)unsupported('resource ID budget');return nextId++;};
    const patternSnapshot=(value:unknown)=>{
      if(!patternsAllowed)unsupported('surface pattern capability not negotiated');
      const p=value as Record<string,unknown>;if(!p||typeof p!=='object')unsupported('invalid surface pattern');
      allow(p,['width','height','repetition','transform','__sourceSnapshot','imageId']);
      if(p.imageId!==undefined||!['repeat','repeat-x','repeat-y','no-repeat'].includes(p.repetition as string)||!Array.isArray(p.transform)||p.transform.length!==6)unsupported('unsupported pattern geometry/source');
      return {s:snapshot(p,p.width,p.height),repetition:p.repetition as 'repeat'|'repeat-x'|'repeat-y'|'no-repeat',matrix:p.transform as unknown as Matrix};
    };
    // Pin any snapshot referenced by a pattern until all pattern resources
    // are released, including a direct image consumed earlier in this frame.
    for(const c of list){
      if(c.op==='image'){const s=snapshot(c);remaining.set(s,(remaining.get(s)??0)+1);}
      if((c.op==='rect'||c.op==='path')&&c.pattern!==undefined)patternSources.add(patternSnapshot(c.pattern).s);
    }
    const surfaceRef=(s:Snapshot)=>{
      let found=surfaceIds.get(s);
      if(found===undefined){found=id();surfaceIds.set(s,found);commands.push({op:'surface',id:found,generation,frame:compile(s.commands,s.width,s.height,depth+1)});}
      return found;
    };
    const paintRef=(c:Record<string,unknown>)=>{
      if(c.pattern!==undefined){
        if(c.gradient!==undefined)unsupported('ambiguous paint source');
        const {s,repetition,matrix:m}=patternSnapshot(c.pattern),sourceId=surfaceRef(s),key='pattern:'+JSON.stringify([sourceId,repetition,m]);
        let found=paintIds.get(key);if(found===undefined){found=id();paintIds.set(key,found);commands.push({op:'pattern',id:found,generation,sourceId,sourceGeneration:generation,repetition,matrix:m});}
        return {id:found,generation};
      }
      if(c.gradient!==undefined){
        const g=c.gradient as Record<string,unknown>;
        if(!g||typeof g!=='object')unsupported('invalid gradient');
        allow(g,['type','args','stops']);
        if(g.type!=='linear'||!Array.isArray(g.args)||g.args.length!==4||!Array.isArray(g.stops)||g.stops.length<1||g.stops.length>AGDL2.maxStops)unsupported('unsupported gradient geometry');
        const args=g.args as [number,number,number,number];
        const stops=(g.stops as Record<string,unknown>[]).map(stop=>{allow(stop,['offset','color']);return {offset:stop.offset as number,argb:opaqueColor(stop.color)};});
        if(args.some(n=>typeof n!=='number'||!Number.isFinite(n))||stops.some(s=>!Number.isFinite(s.offset)))unsupported('gradient numbers');
        const key='gradient:'+JSON.stringify([args,stops]);
        let found=paintIds.get(key);if(found===undefined){found=id();paintIds.set(key,found);commands.push({op:'gradient',id:found,generation,args,stops});}
        return {id:found,generation};
      }
      const argb=opaqueColor(c.color),key='color:'+argb;let found=paintIds.get(key);
      if(found===undefined){found=id();paintIds.set(key,found);commands.push({op:'define',id:found,generation,argb});}
      return {id:found,generation};
    };
    for(const c of list){
      switch(c.op){
        case 'save':case 'restore':allow(c,['op']);commands.push({op:c.op});break;
        case 'clear':
          allow(c,['op','x','y','width','height','color','transform','mode']);
          if(c.color!=='transparent'||(c.mode!==undefined&&c.mode!=='clear'))unsupported('unsupported clear');
          commands.push({op:'clear',rect:rect(c),matrix:matrix(c)});break;
        case 'rect':
          allow(c,['op','x','y','width','height','color','gradient','pattern','transform','alpha','compositeOperation']);drawing(c);
          commands.push({op:'rect',...paintRef(c),rect:rect(c),matrix:matrix(c)});break;
        case 'path':
          allow(c,['op','mode','segments','fillRule','color','gradient','pattern','alpha','compositeOperation',
            'width','lineCap','lineJoin','lineDash','lineDashOffset','miterLimit']);drawing(c);
          if(c.mode==='fill'){
            if(c.width!==undefined||c.lineCap!==undefined||c.lineJoin!==undefined||c.lineDash!==undefined||
                c.lineDashOffset!==undefined||c.miterLimit!==undefined)unsupported('fill path contains stroke state');
            commands.push({op:'fill',...paintRef(c),rule:rule(c),segments:c.segments as Segment[]});
          }else if(c.mode==='stroke'){
            const caps=['butt','round','square'],joins=['miter','round','bevel'];
            const cap=c.lineCap===undefined?'butt':c.lineCap as string,join=c.lineJoin===undefined?'miter':c.lineJoin as string;
            const dash=c.lineDash===undefined?[]:c.lineDash as number[],width=c.width as number;
            const miterLimit=c.miterLimit===undefined?10:c.miterLimit as number;
            const dashOffset=c.lineDashOffset===undefined?0:c.lineDashOffset as number;
            if(!caps.includes(cap)||!joins.includes(join)||!Array.isArray(dash)||dash.length>256||
                !Number.isFinite(width)||width<=0||!Number.isFinite(miterLimit)||miterLimit<=0||
                !Number.isFinite(dashOffset)||dash.some(value=>!Number.isFinite(value)||value<0))unsupported('invalid stroke geometry');
            commands.push({op:'stroke',...paintRef(c),width,cap:cap as 'butt'|'round'|'square',
              join:join as 'miter'|'round'|'bevel',miterLimit,dashOffset,dash,segments:c.segments as Segment[]});
          }else unsupported('unsupported path mode');
          break;
        case 'clip':allow(c,['op','segments','fillRule']);commands.push({op:'clip',rule:rule(c),segments:c.segments as Segment[]});break;
        case 'image':{
          allow(c,['op','x','y','width','height','sourceX','sourceY','sourceWidth','sourceHeight','canvasWidth','canvasHeight','alpha','transform','compositeOperation','imageSmoothingEnabled','imageSmoothingQuality','__sourceSnapshot']);
          if(c.compositeOperation!==undefined&&c.compositeOperation!=='source-over')unsupported('unsupported image blend');
          const s=snapshot(c),found=surfaceRef(s);
          const alpha=c.alpha===undefined?1:c.alpha as number,smooth=c.imageSmoothingEnabled===undefined?true:c.imageSmoothingEnabled;
          const quality=c.imageSmoothingQuality===undefined?'low':c.imageSmoothingQuality;
          if(typeof alpha!=='number'||typeof smooth!=='boolean'||!['low','medium','high'].includes(quality as string))unsupported('unsupported image paint state');
          commands.push({op:'image',id:found,generation,source:[c.sourceX,c.sourceY,c.sourceWidth,c.sourceHeight] as Rect,dest:rect(c),matrix:matrix(c),alpha,smooth:smooth as boolean,quality:quality as 'low'|'medium'|'high'});
          const left=remaining.get(s)!-1;remaining.set(s,left);if(left===0&&!patternSources.has(s))commands.push({op:'release',id:found,generation});break;
        }
        default:unsupported('unrepresented operation: '+String(c.op));
      }
    }
    for(const resourceId of paintIds.values())commands.push({op:'release',id:resourceId,generation});
    for(const s of patternSources){const resourceId=surfaceIds.get(s);if(resourceId!==undefined)commands.push({op:'release',id:resourceId,generation});}
    active.delete(list);
    return {generation,width:w,height:h,commands};
  };
  try{return {kind:'portable',bytes:encodeV2(compile(source,width,height,0),scratch)};}
  catch(error){if(!(error instanceof RangeError))throw error;return {kind:'legacy',reason:error.message};}
}
