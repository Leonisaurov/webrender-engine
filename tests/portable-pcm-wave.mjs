import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {decodePcmWave,resamplePcm,PcmWaveError} from '../src/engine/media/pcm-wave.ts';
const {PI,sin,sqrt}=Math;
function wav(bits,channels,rate,raw,extra=false){
 const fmt=Buffer.alloc(24);fmt.write('fmt ');fmt.writeUInt32LE(16,4);fmt.writeUInt16LE(1,8);fmt.writeUInt16LE(channels,10);fmt.writeUInt32LE(rate,12);fmt.writeUInt32LE(rate*channels*bits/8,16);fmt.writeUInt16LE(channels*bits/8,20);fmt.writeUInt16LE(bits,22);
 const data=Buffer.alloc(8+raw.length+(raw.length&1));data.write('data');data.writeUInt32LE(raw.length,4);Buffer.from(raw).copy(data,8);
 const junk=Buffer.from([74,85,78,75,1,0,0,0,17,0]);const header=Buffer.alloc(12);header.write('RIFF');header.write('WAVE',8);
 const bytes=Buffer.concat([header,fmt,...(extra?[junk]:[]),data]);bytes.writeUInt32LE(bytes.length-8,4);return bytes;
}
const pcm8=decodePcmWave(wav(8,1,8000,[0,128,255],true));assert.deepEqual([...pcm8.channels[0]],[-1,0,127/128]);
const int16=Buffer.alloc(8);[-32768,32767,0,16384].forEach((v,i)=>int16.writeInt16LE(v,i*2));
const stereo=decodePcmWave(wav(16,2,48000,int16));assert.deepEqual([...stereo.channels[0]],[-1,0]);assert.deepEqual([...stereo.channels[1]],[32767/32768,.5]);
const pcm24=decodePcmWave(wav(24,1,44100,[0,0,128,0,0,0,255,255,127]));assert.deepEqual([...pcm24.channels[0]],[-1,0,8388607/8388608]);
const int32=Buffer.alloc(12);[-2147483648,0,1073741824].forEach((v,i)=>int32.writeInt32LE(v,i*4));
assert.deepEqual([...decodePcmWave(wav(32,1,44100,int32)).channels[0]],[-1,0,.5]);
assert.equal(decodePcmWave(Buffer.from('OggS')),null);
const unsupported=wav(16,1,44100,[0,0]);unsupported.writeUInt16LE(3,20);assert.equal(decodePcmWave(unsupported),null);
const bad=wav(16,2,44100,[0,0]);assert.throws(()=>decodePcmWave(bad),e=>e instanceof PcmWaveError&&e.code==='encoding');
const cut=wav(8,1,8000,[0,128,255],true).subarray(0,-1);assert.throws(()=>decodePcmWave(cut),/Truncated/);
assert.throws(()=>decodePcmWave(wav(16,2,48000,int16),3),/budget/);
assert.throws(()=>resamplePcm(stereo,48000,3),/budget/);
function signal(rate,freq,amp=1){return {sampleRate:rate,frames:rate,channels:[Float32Array.from({length:rate},(_,i)=>amp*sin(2*PI*freq*i/rate))]}}
function rms(v,start=0,end=v.length){let s=0;for(let i=start;i<end;i++)s+=v[i]*v[i];return sqrt(s/(end-start));}
const unity=resamplePcm({sampleRate:44100,frames:10,channels:[new Float32Array(10).fill(.25)]},48000);assert.ok(unity.channels[0].every(x=>Math.abs(x-.25)<1e-6));
const up=resamplePcm(signal(44100,440,.4),48000);assert.equal(up.frames,48000);
assert.ok(Math.abs(rms(up.channels[0],240,48000-240)-.4/sqrt(2))<.002);
const down=resamplePcm(signal(48000,12000),16000);assert.ok(rms(down.channels[0],128,16000-128)<.03,'anti-alias rejection');
const inputPath=process.argv[2],oraclePath=process.argv[3];assert.ok(inputPath&&oraclePath,'CI actual tone.wav and ffmpeg oracle required');
const file=await readFile(inputPath),fixture=decodePcmWave(file);assert.equal(fixture.sampleRate,44100);assert.equal(fixture.frames,132300);assert.equal(fixture.channels.length,1);
const output=resamplePcm(fixture,48000);assert.equal(output.frames,144000);
const oracle=await readFile(oraclePath);assert.equal(oracle.length,output.frames*4);let squared=0,max=0,n=0;
for(let i=240;i<output.frames-240;i++){const d=output.channels[0][i]-oracle.readFloatLE(i*4);squared+=d*d;max=Math.max(max,Math.abs(d));n++;}
const error=sqrt(squared/n);assert.ok(error<.001,'portable resampler vs independent ffmpeg PCM RMS '+error);assert.ok(max<.005,'portable resampler interior peak diff '+max);
console.log('PORTABLE_PCM_WAVE_ACTUAL_TONE_ORACLE_OK',JSON.stringify({frames:output.frames,sampleRate:output.sampleRate,channels:output.channels.length,rms:rms(output.channels[0]),oracleInteriorRmsError:error,oracleInteriorPeakError:max,antiAliasRms:rms(down.channels[0],128,16000-128)}));
