/** Native Lua WebGL/WebGL2 guest bridge over Aurora's existing per-document
 * CanvasRegistry and GLSession. No second GPU backend or JS guest evaluation. */
import type {Element} from '../dom/nodes';
import type {LuaCanvas2DState} from './canvas2d';
import {LuaRawMediaBytes} from './base64-loop';

export type GLDescription={mode:'webgl'|'webgl2';constants:Record<string,number>;methods:string[];width:number;height:number};
export type LuaGLArg=null|number|string|boolean|number[]|LuaGLResource|LuaGLTypedData;
const types:Record<string,{size:number;read:(v:DataView,p:number)=>number}>={
  Uint8Array:{size:1,read:(v,p)=>v.getUint8(p)},Uint8ClampedArray:{size:1,read:(v,p)=>v.getUint8(p)},
  Int8Array:{size:1,read:(v,p)=>v.getInt8(p)},Uint16Array:{size:2,read:(v,p)=>v.getUint16(p,true)},
  Int16Array:{size:2,read:(v,p)=>v.getInt16(p,true)},Uint32Array:{size:4,read:(v,p)=>v.getUint32(p,true)},
  Int32Array:{size:4,read:(v,p)=>v.getInt32(p,true)},Float32Array:{size:4,read:(v,p)=>v.getFloat32(p,true)},
};
export const LUA_GL_MAX_BYTES=256*1024;
export class LuaGLTypedData{
  constructor(private readonly type:string,private readonly bytes:Uint8Array<ArrayBuffer>){}
  descriptor(){
    if(!Object.hasOwn(types,this.type)||this.bytes.byteLength>LUA_GL_MAX_BYTES)throw new Error('Invalid or oversized WebGL raw array');
    const t=types[this.type];if(this.bytes.byteLength%t.size)throw new Error('Misaligned WebGL raw array');
    const v=new DataView(this.bytes.buffer,this.bytes.byteOffset,this.bytes.byteLength),data:number[]=[];
    for(let p=0;p<v.byteLength;p+=t.size){const x=t.read(v,p);if(!Number.isFinite(x))throw new Error('Nonfinite WebGL array value');data.push(x);}
    return {type:this.type,data};
  }
}
export class LuaGLResource{
  constructor(private readonly owner:LuaGLContext,private readonly id:number,readonly kind:string){}
  descriptor(owner:LuaGLContext){if(owner!==this.owner)throw new Error('Foreign WebGL object');return {ref:this.id};}
}
export class LuaGLContext{
  private readonly resources=new Map<number,LuaGLResource>();
  private readonly methods:Set<string>;
  readonly mode:'webgl'|'webgl2';
  constructor(private readonly state:LuaCanvas2DState,readonly canvas:Element,private readonly description:GLDescription){
    this.methods=new Set(description.methods.filter(m=>!['getExtension','getSupportedExtensions','getContextAttributes'].includes(m)));this.mode=description.mode;
  }
  getConstant(key:string){this.state.assertActive(this.canvas);return Object.hasOwn(this.description.constants,key)?this.description.constants[key]:null;}
  hasMethod(key:string){this.state.assertActive(this.canvas);return this.methods.has(key);}
  get drawingBufferWidth(){return this.state.rpc(this.canvas,{op:'glSize',key:'width'});}
  get drawingBufferHeight(){return this.state.rpc(this.canvas,{op:'glSize',key:'height'});}
  invoke(method:string,args:LuaGLArg[]){
    this.state.assertActive(this.canvas);
    if(!this.methods.has(method)||args.length>12||['getExtension','getSupportedExtensions','getContextAttributes'].includes(method))throw new Error('WebGL method outside bounded Lua profile: '+method);
    const payload=args.map(v=>v instanceof LuaGLResource?v.descriptor(this):v instanceof LuaGLTypedData?v.descriptor():v);
    const value=this.state.rpc(this.canvas,{op:'glCall',method,args:payload}) as any;
    if(value==null||typeof value==='boolean'||typeof value==='number'||typeof value==='string')return value;
    if(Array.isArray(value)){
      if(method==='readPixels'){if(value.some(v=>!Number.isInteger(v)||v<0||v>255))throw new Error('Invalid native WebGL pixel readback');return new LuaRawMediaBytes(Uint8Array.from(value));}
      if(value.length>4096||value.some(v=>typeof v!=='number'||!Number.isFinite(v)))throw new Error('WebGL readback outside native Lua sequence profile');return value;
    }
    if(typeof value.ref==='number'&&Number.isInteger(value.ref)&&value.ref>0&&typeof value.kind==='string'){
      let obj=this.resources.get(value.ref);if(!obj){obj=new LuaGLResource(this,value.ref,value.kind);this.resources.set(value.ref,obj);}return obj;
    }
    throw new Error('WebGL result outside explicit native Lua profile');
  }
}
