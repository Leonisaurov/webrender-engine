import {ManifestPortableStreamingPlayback} from '../engine/media/manifest-portable-streaming-playback.ts';
import {fetchBoundedStreamResource} from '../engine/media/indexed-portable-streaming-playback.ts';

const byId=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T;
const canvas=byId<HTMLCanvasElement>('screen'),format=byId<HTMLSelectElement>('format'),quality=byId<HTMLSelectElement>('quality');
const play=byId<HTMLButtonElement>('play'),pause=byId<HTMLButtonElement>('pause'),stop=byId<HTMLButtonElement>('stop'),seek=byId<HTMLButtonElement>('seek');
const slider=byId<HTMLInputElement>('timeline'),seektime=byId<HTMLInputElement>('seektime'),form=byId<HTMLFormElement>('seekform');
const status=byId('status'),clock=byId('clock'),buffertext=byId('buffertext'),buffer=byId<HTMLMeterElement>('buffer'),detail=byId('detail'),error=byId('error');
const support=globalThis.isSecureContext&&typeof globalThis.VideoDecoder==='function'&&typeof globalThis.AudioContext==='function'&&typeof (globalThis as any).AudioDecoder==='function'&&typeof globalThis.EncodedVideoChunk==='function'&&typeof (globalThis as any).EncodedAudioChunk==='function'&&!!globalThis.crypto?.subtle&&!!canvas.getContext('2d');
let player:ManifestPortableStreamingPlayback|null=null,abort:AbortController|null=null,epoch=0,busy:'open'|'load'|'seek'|'resume'|null=null,wanted=false,duration=12.024;
let failure=false;
const labels={playing:'Reproduciendo',paused:'Pausado',waiting:'Esperando datos',ended:'Finalizado',failed:'Error',disposed:'Detenido'} as const;
const fmt=(us:number)=>(us/1e6).toFixed(2);
function report(e:unknown){error.hidden=false;error.textContent=e instanceof Error?e.message:String(e);}
function clearError(){error.hidden=true;error.textContent='';}
function choice(i:number){return quality.value==='auto'?i%2:Number(quality.value);}
function render(){
 const s=player?.status;const position=s?.positionUs??0,ahead=Math.max(0,(s?.availableUs??0)-position);
 status.dataset.state=!support?'unsupported':failure?'error':busy=== 'open'?'opening':busy==='seek'?'seeking':s?.state??'idle';
 status.dataset.positionUs=String(position);
 status.textContent=!support?'No compatible':failure?'Error':busy==='open'?'Abriendo manifiesto…':busy==='seek'?'Buscando…':s?labels[s.state]:'Listo';
 clock.textContent=fmt(position)+' / '+duration.toFixed(2)+' s';buffertext.textContent=fmt(ahead)+' s';buffer.value=Math.min(3,ahead/1e6);
 if(document.activeElement!==slider)slider.value=String(position/1e6);
 slider.setAttribute('aria-valuetext',fmt(position)+' segundos');
 format.disabled=!!abort;play.disabled=!support||busy==='open'||busy==='seek'||busy==='resume'||(!failure&&wanted&&!!player);
 pause.disabled=!player||failure||!wanted||busy==='open'||busy==='seek'||busy==='resume';
 stop.disabled=!abort;slider.disabled=!player||failure||busy==='open';seektime.disabled=slider.disabled;seek.disabled=slider.disabled;
 if(s)detail.textContent='Segmentos verificados: '+s.knownSegments+' · Próximo: '+(s.nextIndex+1)+' · '+(s.frame?s.frame.width+' × '+s.frame.height:'sin cuadro')+' · '+s.framesHeld+' cuadros en búfer';
}
function reset(){
 epoch++;wanted=false;busy=null;const old=player;player=null;abort?.abort();abort=null;failure=false;
 void old?.dispose().catch(()=>{});canvas.getContext('2d')?.clearRect(0,0,canvas.width,canvas.height);
 detail.textContent='Selecciona Reproducir para abrir el manifiesto.';clearError();render();
}
async function start(){
 if(!support)return;
 if(player&&!failure&&player.status.state!=='ended'&&player.status.state!=='disposed'){
  clearError();wanted=true;busy='resume';const current=epoch,p=player;render();
  try{await p.play();}catch(e){if(current===epoch){failure=true;wanted=false;report(e);}}finally{if(current===epoch){busy=null;render();}}return;
 }
 if(abort)reset();clearError();wanted=true;busy='open';failure=false;const current=++epoch,controller=new AbortController();abort=controller;render();
 let opened:ManifestPortableStreamingPlayback|undefined;
 try{
  const kind=format.value==='dash'?'dash':'hls';
  opened=await ManifestPortableStreamingPlayback.open(canvas,new URL(kind==='hls'?'./fixtures/master.m3u8':'./fixtures/adaptive.mpd',location.href).href,kind,{},(uri,signal,range)=>fetchBoundedStreamResource(uri,AbortSignal.any([signal,controller.signal]),range));
  if(current!==epoch){await opened.dispose();return;}
  player=opened;duration=opened.renditions[0].segments.reduce((n,s)=>n+s.durationUs,0)/1e6;slider.max=String(duration);seektime.max=String(Math.floor(duration*10)/10);
  await opened.loadNext(choice(0));if(current!==epoch)return;
  await opened.play();
 }catch(e){if(current===epoch){failure=true;wanted=false;report(e);await opened?.dispose();}}finally{if(current===epoch){busy=null;render();}}
}
async function seekTo(seconds:number){
 if(!player||failure||!Number.isFinite(seconds)||seconds<0||seconds>=duration){report(new RangeError('Posición fuera del video.'));return;}
 const p=player,current=++epoch,resume=wanted;busy='seek';clearError();render();
 try{
  const target=Math.round(seconds*1e6);
  let i=0,edge=0;for(const s of p.renditions[0].segments){edge+=s.durationUs;if(target<edge)break;i++;}
  await p.seek(target,resume,choice(i));
 }catch(e){if(current===epoch){report(e);const s=p.status;if(s.state==='disposed'||s.state==='failed'){failure=true;wanted=false;}}}
 finally{if(current===epoch){busy=null;render();}}
}
async function pump(){
 const p=player;if(!p||busy||failure||!wanted)return;
 const s=p.status;if(s.state==='ended'){wanted=false;render();return;}
 if(s.state==='failed'||s.state==='disposed'){failure=true;wanted=false;report(new Error('La reproducción portátil se detuvo.'));render();return;}
 if(s.nextIndex>=p.renditions[0].segments.length||s.availableUs-s.positionUs>700000)return;
 const current=epoch;busy='load';
 try{await p.loadNext(choice(s.nextIndex));}
 catch(e){if(current===epoch){wanted=false;failure=true;report(e);}}finally{if(current===epoch){busy=null;render();}}
}
play.addEventListener('click',()=>void start());pause.addEventListener('click',()=>{if(!player)return;wanted=false;try{player.pause();}catch(e){report(e);}render();});stop.addEventListener('click',reset);
slider.addEventListener('input',()=>{seektime.value=slider.value;slider.setAttribute('aria-valuetext',Number(slider.value).toFixed(2)+' segundos');});
slider.addEventListener('change',()=>void seekTo(Number(slider.value)));
form.addEventListener('submit',e=>{e.preventDefault();void seekTo(seektime.valueAsNumber);});
const timer=setInterval(()=>{render();void pump();},50);
window.addEventListener('pagehide',()=>{clearInterval(timer);reset();},{once:true});
if(!support){failure=true;report(new Error('Se requieren contexto seguro, Canvas 2D, WebCodecs AVC/AAC, Web Audio y SHA-256. Este navegador no ofrece las APIs necesarias; no se usará MediaSource.'));}
render();
