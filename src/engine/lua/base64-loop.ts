// Exact bounded implementation of the two documented pure byte-building loops.
// Inputs are JS UTF-16 code units: both loops stop at the first '=', contain
// no implicit padding/whitespace normalization, and allocate floor(n*3/4).
export const MAX_BASE64_LOOP_UNITS=512*1024;
export const MAX_BASE64_LOOP_UTF8_BYTES=MAX_BASE64_LOOP_UNITS*3;
export const MAX_BASE64_LOOP_DOCUMENT_BYTES=8*1024*1024;
export type Base64LoopProfile='mp4-base64-loop-v1'|'pcm-base64-loop-v1';
export class LuaRawMediaBytes {constructor(readonly bytes:Uint8Array<ArrayBuffer>){}}
export class LuaBase64LoopResult {
 readonly bytes:LuaRawMediaBytes;
 constructor(bytes:Uint8Array<ArrayBuffer>,readonly length:number){this.bytes=new LuaRawMediaBytes(bytes)}
 get capacity(){return this.bytes.bytes.byteLength;}
}
export function decodeBase64Loop(profile:Base64LoopProfile,input:string):LuaBase64LoopResult {
 if(profile!=='mp4-base64-loop-v1'&&profile!=='pcm-base64-loop-v1')throw new Error('Unknown Base64 loop profile');
 if(typeof input!=='string'||input.length>MAX_BASE64_LOOP_UNITS)throw new Error('Base64 loop input exceeds its text budget');
 const chars='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/',bytes=new Uint8Array(Math.floor(input.length*3/4));let n=0,v=0,bits=0;
 for(let i=0;i<input.length;i++){
  const c=input[i];if(c==='=')break;const k=chars.indexOf(c);if(k<0&&profile==='mp4-base64-loop-v1')throw new Error('bad base64');
  v=(v<<6)|k;bits+=6;if(bits>=8){bits-=8;bytes[n++]=(v>>bits)&255;}
 }
 return new LuaBase64LoopResult(bytes,n);
}
