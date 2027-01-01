import {fetchBoundedStreamResource} from '../src/engine/media/indexed-portable-streaming-playback.ts';
import {ManifestPortableStreamingPlayback} from '../src/engine/media/manifest-portable-streaming-playback.ts';
import {locatePortableSeek,streamEndTick,type PortableStreamIndex} from '../src/engine/media/portable-stream-index.ts';
const wait=async(f:()=>boolean,label:string,ms=8000)=>{const until=performance.now()+ms;while(!f()){if(performance.now()>until)throw Error('Timeout '+label);await new Promise(r=>setTimeout(r,16));}};
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
(globalThis as any).runManifestLongSeek=async(kind:'hls'|'dash')=>{
 const ref=new DataView(await (await fetch('/audio-reference.pcm')).arrayBuffer());
 const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;document.body.append(canvas);const ctx=canvas.getContext('2d')!;
 const scratch=document.createElement('canvas');scratch.width=320;scratch.height=180;const sc=scratch.getContext('2d')!;
 const mosaic=document.createElement('canvas');mosaic.width=960;mosaic.height=360;const mc=mosaic.getContext('2d')!;
 const signature=(c:CanvasRenderingContext2D)=>{const result:number[]=[];for(const y of [15,47,90,137,165])for(const x of [23,61,160,271,300])result.push(...c.getImageData(x,y,1,1).data);return result;};
 const targets=new Map<number,number>([[1,0]]),stats=new Map<number,{first:number;end:number;count:number;checked:number;maxError:number;prerollMaxError:number}>(),signatures=new Map<string,number[]>();
 const hashes:Promise<any>[]=[];let activeEpoch=0,staleCallbacks=0;
 const player=await ManifestPortableStreamingPlayback.open(canvas,kind==='hls'?'/master.m3u8':'/adaptive.mpd',kind,epoch=>{
  activeEpoch=epoch;
  return {
   audio(start,channels){
    if(epoch!==activeEpoch)staleCallbacks++;
    const target=targets.get(epoch);if(target===undefined||channels.length!==1)throw Error('Missing reference target');
    let s=stats.get(epoch);if(!s){s={first:start,end:start,count:0,checked:0,maxError:0,prerollMaxError:0};stats.set(epoch,s);}
    if(start!==s.end)throw Error('AAC sample callback gap');
    for(const v of channels[0]){const at=s.end;if(at>=ref.byteLength/4||!Number.isFinite(v))throw Error('PCM reference overflow');const d=Math.abs(v-ref.getFloat32(at*4,true));if(at>=target){s.maxError=Math.max(s.maxError,d);s.checked++;}else s.prerollMaxError=Math.max(s.prerollMaxError,d);s.end++;s.count++;}
   },
   video(frame,generation){
    if(epoch!==activeEpoch)staleCallbacks++;
    const w=frame.displayWidth,h=frame.displayHeight,timestamp=frame.timestamp;
    sc.drawImage(frame,0,0,320,180);signatures.set(epoch+':'+timestamp,signature(sc));
    if(frame.format!=='I420'||w%2||h%2)throw Error('I420 fixture expected');
    const clone=frame.clone(),y=w*h,c=y/4,bytes=new Uint8Array(y+2*c);
    const p=clone.copyTo(bytes,{rect:clone.visibleRect!,layout:[{offset:0,stride:w},{offset:y,stride:w/2},{offset:y+c,stride:w/2}]})
     .then(()=>crypto.subtle.digest('SHA-256',bytes)).then(d=>({epoch,generation,timestamp,w,h,bytes:bytes.length,digest:Array.from(new Uint8Array(d),v=>v.toString(16).padStart(2,'0')).join('')})).finally(()=>clone.close());
    void p.catch(()=>{});hashes.push(p);
   }
  };
 });
 const events:any[]=[];
 const observe=(label:string,slot?:number)=>{
  const status=player.status,pixels=signature(ctx),expected=status.frame&&signatures.get(status.epoch+':'+status.frame.timestampUs);
  const exactDisplay=!!expected&&expected.every((v,i)=>v===pixels[i]);
  if(slot!==undefined)mc.drawImage(canvas,(slot%3)*320,Math.floor(slot/3)*180);
  const r={label,...status,exactDisplay,rms:player.audioRms(),wallMs:performance.now()};events.push(r);return r;
 };
 try{
  await player.loadNext(0);
  let undiscoveredRejected=false;try{await player.seek(8000000,false);}catch(e){undiscoveredRejected=String(e).includes('ambiguous declared segment boundary');}if(!undiscoveredRejected||player.verifiedIndex!==null)throw Error('Ambiguous boundary must refuse without eager fetch');
  await player.play();
  await wait(()=>player.status.positionUs>=300000&&player.audioRms()>.01,'first live frame');observe('first live',0);
  for(let i=1;i<player.renditions[0].segments.length;i++){
   await wait(()=>{const s=player.status;return s.availableUs-s.positionUs<=700000;},'buffer drain '+i);
   const p=player.loadNext(i%2);
   if(i===2||i===7){
    await wait(()=>player.status.state==='waiting','network wait '+i);const w=observe('waiting '+i);await sleep(120);const h=observe('held '+i);if(w.positionTick!==h.positionTick)throw Error('Clock moved during network underrun');
   }
   await p;observe('admitted '+i);
   if(i===5)observe('midstream',1);
  }
  await wait(()=>player.status.state==='ended','long end',8000);const ended=observe('long ended',2);await sleep(100);observe('long quiet');
  const index=player.verifiedIndex;if(!index)throw Error('Verified exact index missing');
  // Seek into an evicted region after end. Start one complete indexed AVC/AAC
  // fragment earlier, decode but do not present discarded preroll PCM.
  const seekUs=4400000,seekPos=locatePortableSeek(index,seekUs);
  targets.set(2,seekPos.targetTick);const evictedResult=await player.seek(seekUs,false);const evicted=observe('evicted seek ready',3);
  // Forward within the newly decoded retained window, no network or new AAC epoch.
  const retainedUs=4600000,retainedPos=locatePortableSeek(index,retainedUs);
  const retainedResult=await player.seek(retainedUs,false);const retained=observe('retained seek ready',4);
  await player.play();await wait(()=>player.status.positionUs>=4800000&&player.audioRms()>.01,'seek playback');observe('seek playing');
  player.pause();
  // Supersede a pending delayed actual HTTP load with another evicted seek.
  const pending=player.loadNext();void pending.catch(()=>{});await sleep(80);
  const seekAgainUs=8400000,againPos=locatePortableSeek(index,seekAgainUs);
  targets.set(3,againPos.targetTick);const again=await player.seek(seekAgainUs,false);
  let staleRejected=false;try{await pending;}catch(e){staleRejected=(e as Error).name==='AbortError';}
  observe('second evicted seek ready',5);
  await player.play();await wait(()=>player.status.positionUs>=8600000&&player.audioRms()>.01,'second seek playback');observe('second seek playing');player.pause();
  const rows=await Promise.all(hashes);
  targets.set(4,seekPos.targetTick);let changedRejected=false;try{await player.seek(seekUs,false);}catch(e){changedRejected=String(e).includes('differs from verified VOD bytes');}if(!changedRejected||stats.has(4))throw Error('Changed refetch bytes must reject before decode');const result={index,undiscoveredRejected,changedRejected,events,frames:rows,stats:[...stats.entries()],referenceSamples:ref.byteLength/4,programEndTick:streamEndTick(index),ended,evictedResult,retainedResult,again,seekPos,retainedPos,againPos,evicted,retained,staleRejected,staleCallbacks,mosaic:mosaic.toDataURL(),userAgent:navigator.userAgent};
  await player.dispose();return {...result,disposed:player.status};
 }catch(e){console.error('LONG STREAM FAILURE',JSON.stringify({state:player.status,events,stats:[...stats.entries()]}));throw e;}finally{await player.dispose();}
};

(globalThis as any).runEarlyManifestSeek=async(kind:'hls'|'dash')=>{
 const ref=new DataView(await (await fetch('/audio-reference.pcm')).arrayBuffer());
 const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;document.body.append(canvas);const ctx=canvas.getContext('2d')!;
 const scratch=document.createElement('canvas');scratch.width=320;scratch.height=180;const sc=scratch.getContext('2d')!;
 const mosaic=document.createElement('canvas');mosaic.width=960;mosaic.height=360;const mc=mosaic.getContext('2d')!;
 const signature=(c:CanvasRenderingContext2D)=>{const result:number[]=[];for(const y of [15,47,90,137,165])for(const x of [23,61,160,271,300])result.push(...c.getImageData(x,y,1,1).data);return result;};
 const targets=new Map<number,number>([[1,0]]),stats=new Map<number,{first:number;end:number;count:number;checked:number;maxError:number;prerollMaxError:number}>(),signatures=new Map<string,number[]>();
 const hashes:Promise<any>[]=[];let activeEpoch=0,staleCallbacks=0;
 const player=await ManifestPortableStreamingPlayback.open(canvas,kind==='hls'?'/master.m3u8':'/adaptive.mpd',kind,epoch=>{
  activeEpoch=epoch;
  return {
   audio(start,channels){
    if(epoch!==activeEpoch)staleCallbacks++;
    const target=targets.get(epoch);if(target===undefined||channels.length!==1)throw Error('Missing reference target');
    let s=stats.get(epoch);if(!s){s={first:start,end:start,count:0,checked:0,maxError:0,prerollMaxError:0};stats.set(epoch,s);}
    if(start!==s.end)throw Error('AAC sample callback gap');
    for(const v of channels[0]){const at=s.end;if(at>=ref.byteLength/4||!Number.isFinite(v))throw Error('PCM reference overflow');const d=Math.abs(v-ref.getFloat32(at*4,true));if(at>=target){s.maxError=Math.max(s.maxError,d);s.checked++;}else s.prerollMaxError=Math.max(s.prerollMaxError,d);s.end++;s.count++;}
   },
   video(frame,generation){
    if(epoch!==activeEpoch)staleCallbacks++;
    const w=frame.displayWidth,h=frame.displayHeight,timestamp=frame.timestamp;
    sc.drawImage(frame,0,0,320,180);signatures.set(epoch+':'+timestamp,signature(sc));
    if(frame.format!=='I420'||w%2||h%2)throw Error('I420 fixture expected');
    const clone=frame.clone(),y=w*h,c=y/4,bytes=new Uint8Array(y+2*c);
    const p=clone.copyTo(bytes,{rect:clone.visibleRect!,layout:[{offset:0,stride:w},{offset:y,stride:w/2},{offset:y+c,stride:w/2}]})
     .then(()=>crypto.subtle.digest('SHA-256',bytes)).then(d=>({epoch,generation,timestamp,w,h,bytes:bytes.length,digest:Array.from(new Uint8Array(d),v=>v.toString(16).padStart(2,'0')).join('')})).finally(()=>clone.close());
    void p.catch(()=>{});hashes.push(p);
   }
  };
 });

 const observe=(label:string)=>{const status=player.status,expected=status.frame&&signatures.get(status.epoch+':'+status.frame.timestampUs);return {label,...status,exactDisplay:!!expected&&expected.every((v,i)=>v===signature(ctx)[i]),rms:player.audioRms()};};
 const events:any[]=[];
 try{
  await player.loadNext(0);await player.play();
  await wait(()=>player.status.positionUs>=300000&&player.audioRms()>.01,'initial live');events.push(observe('initial live'));
  const target=(epoch:number,us:number)=>targets.set(epoch,Math.floor(us*44100/1e6));
  target(2,8400000);await player.seek(8400000,false,1);events.push(observe('early forward'));
  await player.play();await wait(()=>player.status.positionUs>=8600000&&player.audioRms()>.01,'early forward live');events.push(observe('early forward live'));player.pause();
  target(3,4400000);const pending=player.seek(4400000,false,0);void pending.catch(()=>{});await sleep(100);
  target(4,10400000);await player.seek(10400000,false,1);let staleRejected=false;try{await pending;}catch(err){staleRejected=(err as Error).name==='AbortError';}events.push(observe('superseding forward'));
  await player.play();await wait(()=>player.status.positionUs>=10600000&&player.audioRms()>.01,'superseding live');events.push(observe('superseding live'));player.pause();
  target(5,4400000);await player.seek(4400000,false,0);events.push(observe('backward'));
  await player.play();await wait(()=>player.status.positionUs>=4600000&&player.audioRms()>.01,'backward live');events.push(observe('backward live'));await player.loadNext(1);events.push(observe('adaptive continuation'));
  player.pause();const rows=await Promise.all(hashes),index=player.verifiedIndex;await player.dispose();
  return {events,frames:rows,stats:[...stats.entries()],staleRejected,staleCallbacks,index,disposed:player.status};
 }finally{await player.dispose();}
};


(globalThis as any).runPortableRangeRefusals=async()=>{
 const signal=AbortSignal.timeout(5000),range={start:2,end:5};
 const valid=Array.from(await fetchBoundedStreamResource('/range-proof-valid',signal,range));
 const errors:Record<string,string>={};
 for(const k of ['ignored','wrong-start','unknown-total','short','long','wrong-length','encoded','unexpected-partial']){
  try{await fetchBoundedStreamResource('/range-proof-'+k,signal,k==='unexpected-partial'?undefined:range);}
  catch(e){errors[k]=String(e);}
 }
 return {valid,errors};
};

(globalThis as any).runPortableRetryRefusals=async()=>{
 const errors:Record<string,string>={};
 for(const k of ['exhausted','retry-after','not-found']){
  try{await fetchBoundedStreamResource('/retry-proof-'+k,AbortSignal.timeout(5000));}
  catch(e){errors[k]=String(e);}
 }
 // Delegate to real Fetch, and abort once the server's response has actually
 // arrived; this targets the retry delay, not initial socket admission.
 const ctl=new AbortController(),original=globalThis.fetch;
 let responses=0;
 globalThis.fetch=async(...args:Parameters<typeof fetch>)=>{
  const r=await original(...args);
  if(new URL(String(args[0]),location.href).pathname==='/retry-proof-abort'){
   responses++;setTimeout(()=>ctl.abort(new DOMException('User stopped','AbortError')),20);
  }
  return r;
 };
 try{await fetchBoundedStreamResource('/retry-proof-abort',ctl.signal);}
 catch(e){errors.abort=(e as Error).name;}
 finally{globalThis.fetch=original;}
 await sleep(800);
 return {errors,responses};
};
