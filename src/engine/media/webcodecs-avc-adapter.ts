/** Experimental host video-codec adapter. Aurora owns all demux/timeline and
 * decode admission; WebCodecs only converts compressed packets to frames.
 * No MediaSource, SourceBuffer, HTMLMediaElement, URL or HTTP dependency.
 * Consumer receives borrowed frames synchronously; the adapter always closes
 * them. No unbounded decoded frame queue. Not a production player or clock.
 */
import type {AvcDecodeBatch} from './fragmented-avc-decode.ts';

function abortable<T>(promise:Promise<T>,signal:AbortSignal):Promise<T>{
  if(signal.aborted)return Promise.reject(signal.reason);
  return new Promise<T>((resolve,reject)=>{
    const abort=()=>{cleanup();reject(signal.reason);};
    const cleanup=()=>signal.removeEventListener('abort',abort);
    signal.addEventListener('abort',abort,{once:true});
    promise.then(value=>{cleanup();resolve(value);},error=>{cleanup();reject(error);});
  });
}
function delay(signal:AbortSignal):Promise<void>{
  if(signal.aborted)return Promise.reject(signal.reason);
  return new Promise((resolve,reject)=>{
    const finish=()=>{signal.removeEventListener('abort',abort);resolve();};
    const timer=setTimeout(finish,4);
    const abort=()=>{clearTimeout(timer);signal.removeEventListener('abort',abort);reject(signal.reason);};
    signal.addEventListener('abort',abort,{once:true});
  });
}
const MAX_QUEUE=8,MAX_PACKETS=512,MAX_PIXELS=4096*2160;

export async function decodeAvcBatches(
  batches:readonly AvcDecodeBatch[],
  receive:(frame:VideoFrame,generation:number)=>void,
  signal?:AbortSignal,
):Promise<{packets:number;frames:number;peakQueue:number;generations:number}>{
  if(typeof VideoDecoder==='undefined'||typeof EncodedVideoChunk==='undefined')
    throw new Error('WebCodecs AVC decoder unavailable');
  const deadline=AbortSignal.timeout(20000),cancel=signal?AbortSignal.any([signal,deadline]):deadline;
  cancel.throwIfAborted();
  const count=batches.reduce((n,b)=>n+b.packets.length,0);
  if(!count||count>MAX_PACKETS||batches.some(b=>!b.packets.length||b.packets[0].type!=='key'))throw new RangeError('Invalid AVC decode window');
  let packets=0,frames=0,peakQueue=0;
  for(const batch of batches){
    cancel.throwIfAborted();
    const config:VideoDecoderConfig={codec:batch.codec,description:new Uint8Array(batch.description),hardwareAcceleration:'prefer-software'};
    const support=await abortable(VideoDecoder.isConfigSupported(config),cancel);
    if(!support.supported)throw new Error('AVC configuration not supported: '+batch.codec);
    let failure:unknown;
    const check=()=>{cancel.throwIfAborted();if(failure!==undefined)throw failure;};
    const decoder=new VideoDecoder({
      output(frame){
        try{
          if(cancel.aborted||failure!==undefined)return;
          if(frame.codedWidth*frame.codedHeight>MAX_PIXELS||frames>=count)throw new RangeError('Decoded frame budget exceeded');
          frames++;
          receive(frame,batch.generation);
        }catch(error){failure=error instanceof Error?error:new Error('Frame consumer failed',{cause:error});}
        finally{frame.close();}
      },
      error(error){failure=error;}
    });
    try{
      decoder.configure(config);
      for(const packet of batch.packets){
        check();
        while(decoder.decodeQueueSize>=MAX_QUEUE){await delay(cancel);check();}
        decoder.decode(new EncodedVideoChunk({type:packet.type,timestamp:packet.timestamp,duration:packet.duration,data:new Uint8Array(packet.data)}));
        packets++;peakQueue=Math.max(peakQueue,decoder.decodeQueueSize);
      }
      await abortable(decoder.flush(),cancel);check();
    }finally{if(decoder.state!=='closed')decoder.close();}
  }
  return {packets,frames,peakQueue,generations:batches.length};
}
