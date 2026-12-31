/** Bounded host-only AAC decoding. Uses the platform codec, not MediaSource.
 * Aurora owns sample bytes, order, timestamps and codec configuration.
 * AudioData is borrowed only during a synchronous consumer call.
 */
import {mediaTimeUs} from './fragmented-avc-decode.ts';
import type {AacDecodePlan} from './fragmented-aac-decode.ts';
import {abortable,delay} from './webcodecs-decode-window.ts';
// Structural host contract also works with TypeScript DOM libraries that
// have not yet included the WebCodecs audio API definitions.
export interface DecodedAudioData {
 readonly sampleRate:number;readonly numberOfFrames:number;readonly numberOfChannels:number;readonly timestamp:number;
 readonly format:string|null;
 copyTo(destination:Float32Array,options:{planeIndex:number;format:'f32-planar'}):void;
 close():void;
}
type AudioConfig={codec:string;description:Uint8Array;sampleRate:number;numberOfChannels:number};
type Decoder={state:string;decodeQueueSize:number;configure(config:AudioConfig):void;decode(chunk:unknown):void;flush():Promise<void>;close():void};
type DecoderConstructor={new(init:{output:(data:DecodedAudioData)=>void;error:(error:DOMException)=>void}):Decoder;isConfigSupported(config:AudioConfig):Promise<{supported?:boolean}>};
type ChunkConstructor={new(init:{type:'key';timestamp:number;duration:number;data:Uint8Array}):unknown};
export async function decodeAacPlan(plan:AacDecodePlan,receive:(data:DecodedAudioData,canonicalTimestamp:number)=>void,signal?:AbortSignal){
 const host=globalThis as unknown as {AudioDecoder?:DecoderConstructor;EncodedAudioChunk?:ChunkConstructor};
 const {AudioDecoder,EncodedAudioChunk}=host;
 if(!AudioDecoder||!EncodedAudioChunk)throw new Error('WebCodecs AAC decoder unavailable');
 if(!plan.packets.length||plan.packets.length>512)throw new RangeError('Invalid AAC decode window');
 const deadline=AbortSignal.timeout(20000),cancel=signal?AbortSignal.any([signal,deadline]):deadline;cancel.throwIfAborted();
 const config:AudioConfig={codec:plan.codec,description:new Uint8Array(plan.description),sampleRate:plan.sampleRate,numberOfChannels:plan.numberOfChannels};
 if(!(await abortable(AudioDecoder.isConfigSupported(config),cancel)).supported)throw new Error('AAC configuration not supported: '+config.codec);
 let failure:unknown,packets=0,frames=0,samples=0,peakQueue=0,maxTimestampDeltaUs=0;
 const check=()=>{cancel.throwIfAborted();if(failure!==undefined)throw failure;};
 const decoder=new AudioDecoder({
   output(data){
     try{
       if(cancel.aborted||failure!==undefined)return;
       if(data.sampleRate!==config.sampleRate||data.numberOfChannels!==config.numberOfChannels||data.numberOfFrames<1||data.numberOfFrames>4096||samples+data.numberOfFrames>512*2048)throw new RangeError('Decoded AAC output budget or format mismatch');
       // Some host codecs truncate fractional microseconds while the integer
       // sample clock rounds them. Retain the source clock, not host rounding.
       const canonicalTimestamp=mediaTimeUs(plan.startTick+samples,config.sampleRate);
       const delta=Math.abs(data.timestamp-canonicalTimestamp);
       if(delta>1)throw new RangeError('AAC output timestamp diverges from source sample clock');
       maxTimestampDeltaUs=Math.max(maxTimestampDeltaUs,delta);
       frames++;samples+=data.numberOfFrames;receive(data,canonicalTimestamp);
     }catch(e){failure=e instanceof Error?e:new Error('Audio consumer failed',{cause:e});}finally{data.close();}
   },error(error){failure=error;}
 });
 try {
   decoder.configure(config);
   for(const packet of plan.packets){
     check();while(decoder.decodeQueueSize>=8){await delay(cancel);check();}
     decoder.decode(new EncodedAudioChunk({type:'key',timestamp:packet.timestamp,duration:packet.duration,data:new Uint8Array(packet.data)}));packets++;peakQueue=Math.max(peakQueue,decoder.decodeQueueSize);
   }
   await abortable(decoder.flush(),cancel);check();
 }finally{if(decoder.state!=='closed')decoder.close();}
 return {packets,frames,samples,peakQueue,maxTimestampDeltaUs,sampleRate:config.sampleRate,channels:config.numberOfChannels};
}
