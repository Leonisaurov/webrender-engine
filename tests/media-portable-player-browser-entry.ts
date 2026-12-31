import {FragmentedMediaTimeline} from '../src/engine/media/fragmented-media-timeline.ts';
import {PortableWebPlayback} from '../src/engine/media/portable-web-playback.ts';
function split(bytes:Uint8Array){
 const d=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),starts:number[]=[];
 for(let p=0;p<bytes.length;){const n=d.getUint32(p);if(n<8||p+n>bytes.length)throw Error('fixture boxes');if(d.getUint32(p+4)===0x6d6f6f66)starts.push(p);p+=n;}
 return {init:bytes.subarray(0,starts[0]),segments:starts.map((p,i)=>bytes.subarray(p,starts[i+1]??bytes.length))};
}
const sleep=(ms:number)=>new Promise<void>(r=>setTimeout(r,ms));
async function waitFor(test:()=>boolean,label:string,timeout=7000){
 const deadline=performance.now()+timeout;while(!test()){if(performance.now()>deadline)throw Error('Timeout '+label);await sleep(16);}
}
(globalThis as any).runPortablePlayer=async()=>{
 const load=async(url:string)=>{const r=await fetch(url);if(!r.ok)throw Error('fixture request');return split(new Uint8Array(await r.arrayBuffer()));};
 const [lo,hi]=await Promise.all([load('/low.mp4'),load('/high.mp4')]);
 const timeline=new FragmentedMediaTimeline();
 for(const [i,f] of [lo,hi,lo].entries()){timeline.setInit(f.init);timeline.append(f.segments[i]);}
 const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;document.body.append(canvas);
 const player=await PortableWebPlayback.prepare(timeline,canvas);
 const ctx=canvas.getContext('2d')!,mosaic=document.createElement('canvas');mosaic.width=960;mosaic.height=180;const mosaicCtx=mosaic.getContext('2d')!;
 const observations:any[]=[];
 function observe(label:string,slot?:number){
   const status=player.status,rgba=Array.from(ctx.getImageData(160,90,1,1).data),rms=player.audioRms();
   if(slot!==undefined)mosaicCtx.drawImage(canvas,slot*320,0);
   const record={label,...status,rgba,rms};observations.push(record);return record;
 }
 try{
   const pcm=player.copyPcm(),response=await fetch('/audio-reference.pcm');if(!response.ok)throw Error('PCM reference fetch');
   const reference=new DataView(await response.arrayBuffer());let pcmMaxError=0;
   for(let i=0;i<pcm.length;i++)pcmMaxError=Math.max(pcmMaxError,Math.abs(pcm[i]-reference.getFloat32(i*4,true)));
   const expectedPresentationSamples=Math.floor(timeline.buffered()[0][1]*44100);
   const expectedValidSamples=timeline.samples(2,0,512).reduce((n,s)=>n+s.duration,0);
   observe('ready');
   await player.resumeAudio();player.play();
   await waitFor(()=>player.status.positionUs>=300000&&player.audioRms()>.01,'first live audio');
   observe('red playing',0);
   player.pause();const paused=observe('paused');
   await sleep(240);const held=observe('paused held');
   player.seek(1400000);observe('paused seek green',1);
   player.play();
   await waitFor(()=>player.status.positionUs>=1600000&&player.audioRms()>.01,'resumed green');observe('green resumed');
   player.seek(2200000);observe('playing seek blue',2);
   await waitFor(()=>player.status.positionUs>=2400000&&player.audioRms()>.01,'blue live audio');observe('blue playing');
   await waitFor(()=>player.status.state==='ended'&&!player.status.sourceActive,'ended');
   await sleep(160);observe('ended');
   player.play();await waitFor(()=>player.status.positionUs>=160000&&player.audioRms()>.01,'replayed');observe('replay red');
   player.pause();
   const result={observations,expectedPresentationSamples,expectedValidSamples,referenceSamples:reference.byteLength/4,pcmMaxError,pcmSamples:pcm.length,pauseDeltaUs:held.positionUs-paused.positionUs,mosaic:mosaic.toDataURL(),userAgent:navigator.userAgent};
   await player.dispose();return {...result,disposed:player.status};
 }finally{await player.dispose();}
};
