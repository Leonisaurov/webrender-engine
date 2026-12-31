/** Portable inclusive byte-range contract. Offsets are safe integers, and
 * each request is bounded to the same resource budget as ordinary fragments.
 */
export const MAX_PORTABLE_RESOURCE=4*1024*1024;
export type HttpByteRange=Readonly<{start:number;end:number}>;
export function validateByteRange(r:HttpByteRange):HttpByteRange{
 if(!Number.isSafeInteger(r.start)||!Number.isSafeInteger(r.end)||r.start<0||r.end<r.start||r.end-r.start+1>MAX_PORTABLE_RESOURCE)throw new RangeError('Portable media: invalid byte range');
 return Object.freeze({start:r.start,end:r.end});
}
export function rangeKey(uri:string,r?:HttpByteRange){return r?uri+'#bytes='+r.start+'-'+r.end:uri;}
export function parseDashByteRange(value:string):HttpByteRange{
 const m=/^(\d+)-(\d+)$/.exec(value);if(!m)throw new RangeError('Portable media: invalid DASH byte range');
 return validateByteRange({start:Number(m[1]),end:Number(m[2])});
}
export function parseHlsByteRange(value:string):HttpByteRange{
 const m=/^(\d+)@(\d+)$/.exec(value);if(!m)throw new RangeError('Portable media: explicit HLS byte-range offset required');
 const length=Number(m[1]),start=Number(m[2]);if(!Number.isSafeInteger(length)||length<1||length>MAX_PORTABLE_RESOURCE)throw new RangeError('Portable media: invalid HLS byte length');
 return validateByteRange({start,end:start+length-1});
}
export function validateContentRange(header:string|null,requested:HttpByteRange){
 const r=validateByteRange(requested),m=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(header??'');
 if(!m||Number(m[1])!==r.start||Number(m[2])!==r.end||!Number.isSafeInteger(Number(m[3]))||Number(m[3])<=r.end)throw new RangeError('Portable media: invalid Content-Range response');
 return r.end-r.start+1;
}
