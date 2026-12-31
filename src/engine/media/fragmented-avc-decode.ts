/** Bounded AVC decode batches from Aurora's owned fMP4 timeline.
 * No platform codec or browser media APIs in this module. Decode order is DTS,
 * output timestamps are PTS. Each configuration generation begins at random
 * access; callers must not interpret a batch boundary as a playback clock.
 */
import type {FragmentedMediaTimeline} from './fragmented-media-timeline.ts';

export type AvcDecodePacket = Readonly<{
  type:'key'|'delta'; timestamp:number; duration:number; data:Uint8Array;
}>;
export type AvcDecodeBatch = Readonly<{
  generation:number; codec:string; description:Uint8Array; packets:readonly AvcDecodePacket[];
}>;
const MAX_PACKETS=512;
function invalid(reason:string):never { throw new RangeError('Portable AVC decode: '+reason); }

/** Round track ticks to nearest integral microsecond without floating overflow. */
export function mediaTimeUs(ticks:number,timescale:number):number {
  if(!Number.isSafeInteger(ticks)||!Number.isSafeInteger(timescale)||timescale<1)invalid('invalid track time');
  const numerator=BigInt(ticks)*1000000n, denominator=BigInt(timescale);
  let whole=numerator/denominator, remainder=numerator%denominator;
  if(remainder<0n){whole--;remainder+=denominator;}
  if(remainder*2n>=denominator)whole++;
  const result=Number(whole);
  if(!Number.isSafeInteger(result))invalid('microsecond timestamp overflow');
  return result;
}

export function avcCodecString(description:Uint8Array):string {
  if(description.length<7||description[0]!==1)invalid('invalid AVCDecoderConfigurationRecord');
  return 'avc1.'+Array.from(description.subarray(1,4),b=>b.toString(16).padStart(2,'0')).join('');
}

/** A finite, read-only snapshot for a decoder qualification run, not a live cursor.
 * Refuse oversized windows instead of silently decoding a truncated program.
 * Re-read on a future seek or new append; the snapshot owns its copied bytes.
 */
export function planAvcDecode(timeline:FragmentedMediaTimeline,trackId:number):AvcDecodeBatch[] {
  if(!Number.isSafeInteger(trackId)||trackId<1)invalid('invalid track ID');
  const samples=timeline.samples(trackId,0,MAX_PACKETS);
  if(timeline.samples(trackId,MAX_PACKETS,1).length)invalid('packet budget exceeded');
  if(!samples.length)invalid('no encoded video samples');
  const batches:Array<{generation:number;codec:string;description:Uint8Array;packets:AvcDecodePacket[]}>=[];
  let previousEnd:number|undefined;
  for(const sample of samples){
    const track=timeline.configuration(sample.generation,trackId);
    if(!track||track.handler!=='vide'||track.codec!=='avc1'||!track.configuration)invalid('AVC configuration required');
    if(previousEnd!==undefined&&sample.dts<previousEnd)invalid('nonmonotonic decode samples');
    previousEnd=sample.dts+sample.duration;
    let batch=batches.at(-1);
    if(!batch||batch.generation!==sample.generation){
      if(!sample.keyframe)invalid('generation must start at random access');
      batch={generation:sample.generation,codec:avcCodecString(track.configuration),description:track.configuration,packets:[]};
      batches.push(batch);
    }
    const timestamp=mediaTimeUs(sample.pts,track.timescale);
    const duration=mediaTimeUs(sample.pts+sample.duration,track.timescale)-timestamp;
    if(!Number.isSafeInteger(duration)||duration<1)invalid('invalid packet duration');
    batch.packets.push({type:sample.keyframe?'key':'delta',timestamp,duration,data:sample.payload});
  }
  return batches;
}
