import {FragmentedMediaTimeline} from '../src/engine/media/fragmented-media-timeline.ts';
import {planAvcDecode} from '../src/engine/media/fragmented-avc-decode.ts';
import {decodeAvcBatches} from '../src/engine/media/webcodecs-avc-adapter.ts';
function split(bytes:Uint8Array){
 const d=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),starts:number[]=[];
 for(let p=0;p<bytes.length;){const n=d.getUint32(p);if(n<8||p+n>bytes.length)throw Error('fixture boxes');if(d.getUint32(p+4)===0x6d6f6f66)starts.push(p);p+=n;}
 return {init:bytes.subarray(0,starts[0]),segments:starts.map((p,i)=>bytes.subarray(p,starts[i+1]??bytes.length))};
}
(globalThis as any).runPortableAvc=async()=>{
 const load=async(url:string)=>{const r=await fetch(url);if(!r.ok)throw Error('fixture request');return split(new Uint8Array(await r.arrayBuffer()));};
 const [lo,hi]=await Promise.all([load('/low.mp4'),load('/high.mp4')]);
 const timeline=new FragmentedMediaTimeline();
 for(const [i,f] of [lo,hi,lo].entries()){timeline.setInit(f.init);timeline.append(f.segments[i]);}
 const batches=planAvcDecode(timeline,1),canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true})!;
 const mosaic=document.createElement('canvas');mosaic.width=480;mosaic.height=90;const mosaicCtx=mosaic.getContext('2d')!;
 const frames:any[]=[],rawCopies:Promise<string>[]=[];let retained:VideoFrame|undefined;
 const points=[.125,.5,.875];
 const stats=await decodeAvcBatches(batches,(frame,generation)=>{
   retained=frame;const w=frame.displayWidth,h=frame.displayHeight;canvas.width=w;canvas.height=h;ctx.drawImage(frame,0,0,w,h);
   const pixels=[];for(const y of points)for(const x of points){const px=Math.floor(w*x),py=Math.floor(h*y);pixels.push(Array.from(ctx.getImageData(px,py,1,1).data));}
   if(!frames.some(f=>f.generation===generation))mosaicCtx.drawImage(frame,(generation-1)*160,0,160,90);
   frames.push({generation,timestamp:frame.timestamp,width:w,height:h,pixels,colorSpace:frame.colorSpace.toJSON()});
   // Copy coded YUV planes before comparing to ffmpeg. The display's YUV→RGB
   // matrix can legitimately differ for untagged streams, so RGB is not a codec oracle.
   if(frame.format!=='I420'||w%2||h%2)throw Error('fixture requires planar 4:2:0 output');
   const clone=frame.clone(),ySize=w*h,chromaSize=ySize/4;
   const bytes=new Uint8Array(ySize+2*chromaSize);
   const copy=clone.copyTo(bytes,{rect:clone.visibleRect!,layout:[{offset:0,stride:w},{offset:ySize,stride:w/2},{offset:ySize+chromaSize,stride:w/2}]})
     .then(()=>crypto.subtle.digest('SHA-256',bytes))
     .then(hash=>Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join(''))
     .finally(()=>clone.close());
   rawCopies.push(copy);
   // Test-only bounded fixture: observe rejection immediately until joined.
   void copy.catch(()=>{});
 });
 const digests=await Promise.all(rawCopies);frames.forEach((f,i)=>f.yuvDigest=digests[i]);
 const closed=retained!.codedWidth===0&&retained!.codedHeight===0;
 const abort=new AbortController();abort.abort();let aborted=false,consumerFailure=false;let failedFrame:VideoFrame|undefined;
 try{await decodeAvcBatches(batches,()=>{throw Error('unexpected output');},abort.signal);}catch(e){aborted=(e as Error).name==='AbortError';}
 try{await decodeAvcBatches(batches,(frame)=>{failedFrame=frame;throw Error('intentional consumer failure');});}catch(e){consumerFailure=(e as Error).message==='intentional consumer failure';}
 return {stats,frames,closed,aborted,consumerFailure,failedClosed:failedFrame?.codedWidth===0&&failedFrame?.codedHeight===0,expected:batches.flatMap(b=>b.packets.map(p=>({generation:b.generation,timestamp:p.timestamp}))),mosaic:mosaic.toDataURL(),userAgent:navigator.userAgent};
};
