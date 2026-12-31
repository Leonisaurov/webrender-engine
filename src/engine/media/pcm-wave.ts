/** Platform-independent, bounded WAVE PCM decoder. No DOM, AudioContext,
 * native media decoder, network, or platform-specific transport. Unsupported
 * encodings are explicitly distinguished from corrupt supported streams. */
export type PcmAudio = Readonly<{sampleRate:number; frames:number; channels:readonly Float32Array[]}>;
export class PcmWaveError extends Error {
  readonly code:'encoding'|'quota';
  constructor(message:string,code:'encoding'|'quota'){super(message);this.name='PcmWaveError';this.code=code;}
}
const corrupt=(s:string):never=>{throw new PcmWaveError(s,'encoding')};
const quota=(s:string):never=>{throw new PcmWaveError(s,'quota')};
export const PCM_MAX_BYTES=8*1024*1024,PCM_MAX_SAMPLES=4*1024*1024;
const four=(v:Uint8Array,p:number,s:string)=>p+4<=v.length&&v[p]===s.charCodeAt(0)&&v[p+1]===s.charCodeAt(1)&&v[p+2]===s.charCodeAt(2)&&v[p+3]===s.charCodeAt(3);
const validRate=(n:number)=>Number.isInteger(n)&&n>=8000&&n<=192000;
const checkedBudget=(n:number)=>{if(!Number.isSafeInteger(n)||n<0||n>PCM_MAX_SAMPLES)quota('Invalid PCM sample budget');return n;};
/** Return null for formats outside the supported integer-PCM profile, never
 * for a truncated/malformed recognized integer PCM stream. */
export function decodePcmWave(input:Uint8Array,maxSamples=PCM_MAX_SAMPLES):PcmAudio|null {
  checkedBudget(maxSamples);
  if(input.byteLength>PCM_MAX_BYTES)quota('WAVE byte limit');
  if(!four(input,0,'RIFF'))return null;
  if(input.length<12)corrupt('Truncated RIFF header');
  if(!four(input,8,'WAVE'))return null;
  const view=new DataView(input.buffer,input.byteOffset,input.byteLength);
  const end=8+view.getUint32(4,true);
  if(end<12||end>input.length)corrupt('Truncated RIFF container');
  // Respect the declared RIFF boundary rather than parsing trailing bytes.
  let format=-1,channels=0,rate=0,byteRate=0,align=0,bits=0,data=-1,size=0;
  let pos=12,count=0;
  while(pos<end){
    if(++count>1024)quota('Too many WAVE chunks');
    if(pos+8>end)corrupt('Truncated WAVE chunk header');
    const n=view.getUint32(pos+4,true),start=pos+8,next=start+n+(n&1);
    if(next>end)corrupt('Truncated WAVE chunk or padding');
    if(four(input,pos,'fmt ')){
      if(format!==-1||n<16)corrupt('Invalid WAVE format chunk');
      format=view.getUint16(start,true);
      channels=view.getUint16(start+2,true);
      rate=view.getUint32(start+4,true);
      byteRate=view.getUint32(start+8,true);
      align=view.getUint16(start+12,true);
      bits=view.getUint16(start+14,true);
    } else if(four(input,pos,'data')){
      if(data!==-1)corrupt('Duplicate WAVE data chunk');
      data=start;size=n;
    }
    pos=next;
  }
  if(format===-1||data===-1)corrupt('Missing WAVE format or data');
  if(format!==1)return null;
  if(![8,16,24,32].includes(bits))return null;
  if(channels<1||channels>8||!validRate(rate))return null;
  const width=bits/8;
  if(align!==channels*width||byteRate!==rate*align||size%align!==0||size===0)corrupt('Invalid WAVE PCM block geometry');
  const frames=size/align;
  if(frames*channels>maxSamples)quota('WAVE PCM sample budget');
  const result=Array.from({length:channels},()=>new Float32Array(frames));
  for(let i=0,p=data;i<frames;i++)for(let c=0;c<channels;c++,p+=width){
    let sample:number;
    if(bits===8)sample=(input[p]!-128)/128;
    else if(bits===16)sample=view.getInt16(p,true)/32768;
    else if(bits===24){let w=input[p]!|(input[p+1]!<<8)|(input[p+2]!<<16);if(w&0x800000)w-=0x1000000;sample=w/8388608;}
    else sample=view.getInt32(p,true)/2147483648;
    result[c]![i]=sample;
  }
  return {sampleRate:rate,frames,channels:result};
}
const PHASES=512,TAPS=32,RADIUS=TAPS/2,MAX_WORK=64*1024*1024;
/** Deterministic windowed-sinc rational sample-rate conversion. Edge-clamp
 * extension preserves DC, downsampling filters frequencies above new Nyquist.
 * This is a portable DSP primitive, not a promise of bit-exact Web Audio SRC. */
export function resamplePcm(source:PcmAudio,targetRate:number,maxSamples=PCM_MAX_SAMPLES):PcmAudio{
  checkedBudget(maxSamples);
  if(!validRate(source.sampleRate)||!validRate(targetRate)||!Number.isSafeInteger(source.frames)||source.frames<=0||source.channels.length<1||source.channels.length>8||source.channels.some(a=>!(a instanceof Float32Array)||a.length!==source.frames))corrupt('Invalid PCM shape or sample rate');
  if(source.frames*source.channels.length>maxSamples)quota('Input PCM sample budget');
  const frames=Math.ceil(source.frames*targetRate/source.sampleRate),samples=frames*source.channels.length;
  if(samples>maxSamples)quota('Resampled PCM sample budget');
  if(targetRate===source.sampleRate)return source;
  if(samples*TAPS>MAX_WORK)quota('Resampling work budget');
  const ratio=source.sampleRate/targetRate,cutoff=Math.min(1,targetRate/source.sampleRate)*0.94;
  const filters=Array.from({length:PHASES},(_,phase)=>{
    const frac=phase/PHASES,w=new Float64Array(TAPS);let total=0;
    for(let i=0;i<TAPS;i++){
      const x=i-(RADIUS-1)-frac;
      if(Math.abs(x)>=RADIUS)continue;
      const win=0.42+0.5*Math.cos(Math.PI*x/RADIUS)+0.08*Math.cos(2*Math.PI*x/RADIUS);
      const sinc=x===0?cutoff:Math.sin(Math.PI*cutoff*x)/(Math.PI*x);
      w[i]=win*sinc;total+=w[i]!;
    }
    for(let i=0;i<TAPS;i++)w[i]=w[i]!/total;
    return w;
  });
  const channels=source.channels.map(()=>new Float32Array(frames));
  for(let j=0;j<frames;j++){
    const p=j*ratio;let floor=Math.floor(p),phase=Math.round((p-floor)*PHASES);
    if(phase===PHASES){floor++;phase=0;}
    const w=filters[phase]!,start=floor-(RADIUS-1);
    for(let c=0;c<channels.length;c++){
      const input=source.channels[c]!;let sum=0;
      for(let k=0;k<TAPS;k++)sum+=w[k]!*input[Math.max(0,Math.min(input.length-1,start+k))]!;
      channels[c]![j]=sum;
    }
  }
  return {sampleRate:targetRate,frames,channels};
}
