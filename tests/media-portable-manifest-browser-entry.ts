import {ManifestPortableStreamingPlayback} from '../src/engine/media/manifest-portable-streaming-playback.ts';
const wait=async(f:()=>boolean,label:string,ms=8000)=>{const until=performance.now()+ms;while(!f()){if(performance.now()>until)throw Error('Timeout '+label);await new Promise(r=>setTimeout(r,16));}};
(globalThis as any).runManifestPortableStreaming=async(kind:'hls'|'dash')=>{
 const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;document.body.append(canvas);const ctx=canvas.getContext('2d')!;
 const mosaic=document.createElement('canvas');mosaic.width=960;mosaic.height=180;const m=mosaic.getContext('2d')!;
 const refResponse=await fetch('/audio-reference.pcm');const ref=new DataView(await refResponse.arrayBuffer());
 let pcmCount=0,pcmMaxError=0;const hashes:Promise<any>[]=[];
 const player=await ManifestPortableStreamingPlayback.open(canvas,kind==='hls'?'/master.m3u8':'/adaptive.mpd',kind,{
  audio(start,channels){if(start!==pcmCount||channels.length!==1)throw Error('PCM discontinuity');for(const v of channels[0]){if(!Number.isFinite(v)||pcmCount>=ref.byteLength/4)throw Error('Invalid PCM');pcmMaxError=Math.max(pcmMaxError,Math.abs(v-ref.getFloat32(pcmCount*4,true)));pcmCount++;}},
  video(frame,generation){const w=frame.displayWidth,h=frame.displayHeight;if(frame.format!=='I420'||w%2||h%2)throw Error('Fixture I420 required');
   const clone=frame.clone(),y=w*h,c=y/4,bytes=new Uint8Array(y+2*c),timestamp=frame.timestamp;
   const p=clone.copyTo(bytes,{rect:clone.visibleRect!,layout:[{offset:0,stride:w},{offset:y,stride:w/2},{offset:y+c,stride:w/2}]})
    .then(()=>crypto.subtle.digest('SHA-256',bytes)).then(d=>({generation,timestamp,w,h,bytes:bytes.length,digest:Array.from(new Uint8Array(d),v=>v.toString(16).padStart(2,'0')).join('')})).finally(()=>clone.close());
   void p.catch(()=>{});hashes.push(p);
  }
 });
 const events:any[]=[];const observe=(label:string,slot?:number)=>{const r={label,...player.status,rgba:Array.from(ctx.getImageData(160,90,1,1).data),rms:player.audioRms(),wallMs:performance.now()};events.push(r);if(slot!==undefined)m.drawImage(canvas,slot*320,0);return r;};
 try{
  await player.loadNext(0);observe('first admitted');
  let backpressure=false;try{await player.loadNext(1);}catch(e){backpressure=String(e).includes('Streaming backpressure');}if(!backpressure)throw Error('High water rejection missing');observe('backpressure preserved');
  await player.play();await wait(()=>player.status.positionUs>=300000&&player.audioRms()>.01,'early live red');observe('red playing before second request',0);
  // A deliberately late real HTTP response forces underrun; neither source is
  // prefetched. PCM clock must stop and automatically resume at same tick.
  const second=player.loadNext(1);await wait(()=>player.status.state==='waiting','first underrun');const held=observe('waiting first');
  await new Promise(r=>setTimeout(r,120));observe('waiting stable');
  await second;observe('second admitted');
  await wait(()=>player.status.positionUs>=1450000&&player.audioRms()>.01,'green live');observe('green playing',1);
  // Third response arrives early enough that the next range extends the same
  // continuous audio epoch without seeking, reinitialization or re-decoding.
  await player.loadNext(0);observe('third admitted');
  await wait(()=>player.status.positionUs>=2400000&&player.audioRms()>.01,'blue live');observe('blue playing',2);
  await wait(()=>player.status.state==='ended','end');const ended=observe('ended');
  await new Promise(r=>setTimeout(r,100));observe('ended quiet');
  const frames=await Promise.all(hashes);await player.dispose();return {admitted:player.admitted,events,frames,backpressure,pcmCount,pcmMaxError,refSamples:ref.byteLength/4,pauseDeltaUs:events.find(e=>e.label==='waiting stable').positionUs-held.positionUs,ended,disposed:player.status,mosaic:mosaic.toDataURL(),userAgent:navigator.userAgent};
 }finally{await player.dispose();}
};

(globalThis as any).rejectManifestMismatch=async(uri:string)=>{
 const canvas=document.createElement('canvas'),p=await ManifestPortableStreamingPlayback.open(canvas,uri,'dash');
 try{await p.loadNext();throw Error('Unexpected admission');}catch(e){return {error:String(e),status:p.status};}finally{await p.dispose();}
};
