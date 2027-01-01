package com.aurora.runtime.smoketest;

import static com.aurora.runtime.smoketest.NativePortableMediaAdapter.*;
import android.graphics.Bitmap;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioTrack;
import android.media.Image;
import android.media.MediaCodec;
import android.media.MediaFormat;
import android.os.SystemClock;
import com.aurora.runtime.NativeQuickJsRuntime;
import org.json.JSONArray;
import org.json.JSONObject;
import java.nio.ByteBuffer;
import java.util.ArrayDeque;
import java.util.Arrays;
import java.util.Map;
import java.util.TreeMap;

/** Single-owner rolling native media session. The bounded shared JS core supplies
 * demuxed packet plans per independently validated fMP4 fragment. Native codecs
 * are preserved across admissions. This is not exposed to browser guest RPC. */
final class NativePortableMediaSession implements AutoCloseable {
    interface Observer {
        void video(long pts,byte[] yuv) throws Exception;
        void audio(long startTick,byte[] pcm) throws Exception;
    }
    static final int FRAME_CAP=45,PCM_CAP=RATE*3,BUFFER_BYTES=RATE*2;
    private final NativeQuickJsRuntime runtime;
    private final Observer observer;
    private final TreeMap<Long,byte[]> frames=new TreeMap<>();
    private final ArrayDeque<byte[]> pcm=new ArrayDeque<>();
    private MediaCodec video,audio;
    private AudioTrack track;
    private String avcConfig;private final String aacConfig,videoCodec;
    private final boolean allowVideoRollover;
    int videoEpochs,retiredVideoEpochs,videoRollovers;
    private final long targetTick,durationUs,validEndTick;
    private long nextVideoUs,nextAudioTick,outputAudioTick,writtenTicks,lastHead,positionUs;
    private int pendingOffset,pendingBytes;
    private boolean wanted,playing,waiting,closed,finalAdmitted,videoEos,audioEos;
    int decodedFrames,highFrames,highPcmTicks,evictedFrames,waits,resumes,admissions;
    String debug(){return "position="+positionUs+" head="+lastHead+" written="+writtenTicks+" pending="+pendingBytes+" playing="+playing+" waiting="+waiting+" frames="+frames.size();}
    private long lastDisplayed=-1;
    String videoName,audioName;
    NativePortableMediaSession(NativeQuickJsRuntime runtime,JSONObject first,long targetTick,long durationUs,Observer observer)throws Exception{
        this(runtime,first,targetTick,durationUs,observer,false);
    }
    /** Explicit qualification-only opt-in. All normal/browser callers remain
     * on the original fixed AVC configuration contract. */
    NativePortableMediaSession(NativeQuickJsRuntime runtime,JSONObject first,long targetTick,long durationUs,Observer observer,boolean allowVideoRollover)throws Exception{
        this.allowVideoRollover=allowVideoRollover;this.runtime=runtime;this.observer=observer;this.targetTick=targetTick;this.durationUs=durationUs;
        this.validEndTick=(long)Math.floor(durationUs*RATE/1e6);require(targetTick>=0&&targetTick<validEndTick,"seek target");
        JSONObject v=first.getJSONObject("video"),a=first.getJSONObject("audio");
        avcConfig=v.getString("description");aacConfig=a.getString("description");videoCodec=v.getString("codec");
        nextVideoUs=v.getJSONArray("packets").getJSONObject(0).getLong("timestamp");nextAudioTick=tick(a.getJSONArray("packets").getJSONObject(0).getLong("timestamp"));outputAudioTick=nextAudioTick;
        require(nextAudioTick<=targetTick&&nextVideoUs<=us(targetTick),"target requires preceding fragment");
        try{
            video=MediaCodec.createDecoderByType("video/avc");videoName=video.getName();video.configure(videoFormat(v),null,null,0);video.start();videoEpochs++;
            audio=MediaCodec.createDecoderByType("audio/mp4a-latm");audioName=audio.getName();audio.configure(audioFormat(a),null,null,0);audio.start();
            track=new AudioTrack.Builder().setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).build()).setAudioFormat(new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(RATE).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build()).setTransferMode(AudioTrack.MODE_STREAM).setBufferSizeInBytes(Math.max(BUFFER_BYTES,AudioTrack.getMinBufferSize(RATE,AudioFormat.CHANNEL_OUT_MONO,AudioFormat.ENCODING_PCM_16BIT))).build();
            require(track.getState()==AudioTrack.STATE_INITIALIZED,"native streaming AudioTrack");
            // A streaming AudioTrack normally waits for its start threshold,
            // often the entire configured buffer. A one-second fragment may
            // fall just short due to AAC decoder latency; use an explicit
            // bounded startup threshold on the qualified platform.
            if(android.os.Build.VERSION.SDK_INT>=31){int actual=track.setStartThresholdInFrames(4096);require(actual>0&&actual<=4096,"AudioTrack startup threshold "+actual);}
            android.util.Log.i("AuroraRollingMedia","AUDIO_TRACK_BUFFER frames="+track.getBufferSizeInFrames()+" capacity="+track.getBufferCapacityInFrames()+" threshold="+(android.os.Build.VERSION.SDK_INT>=31?track.getStartThresholdInFrames():-1));
            eval("nativeMediaClock("+durationUs+")");clock("seek",0,us(targetTick));positionUs=us(targetTick);
        }catch(Throwable e){close();throw e;}
    }
    private static long tick(long micros){return Math.round(micros*RATE/1e6);}
    static long us(long ticks){return Math.round(ticks*1e6/RATE);}
    private JSONObject eval(String script)throws Exception{return new JSONObject(runtime.evaluate(script,"rolling-native-media.js",3000));}
    private JSONObject clock(String operation,long h,long target)throws Exception{
        return eval("nativeMediaTick("+JSONObject.quote(operation)+","+us(h)+","+target+",[])");
    }
    private long head(){long value=Integer.toUnsignedLong(track.getPlaybackHeadPosition());require(value>=lastHead&&value<=writtenTicks,"audio head outside submitted range");lastHead=value;return value;}
    private void live(){if(closed)throw new IllegalStateException("native media session closed");}
    long positionUs(){return positionUs;}
    boolean waiting(){return waiting;}
    boolean ended(){return finalAdmitted&&videoEos&&audioEos&&lastHead==validEndTick-targetTick;}
    private void bound(){
        long held=pendingBytes/2+writtenTicks-lastHead;require(held<=PCM_CAP&&frames.size()<=FRAME_CAP,"rolling storage cap");
        highFrames=Math.max(highFrames,frames.size());highPcmTicks=Math.max(highPcmTicks,(int)held);
    }
    private void onVideo(long timestamp,Image image)throws Exception{
        byte[] b=imageYuv(image);observer.video(timestamp,b);require(frames.put(timestamp,b)==null,"duplicate frame");decodedFrames++;bound();
    }
    private void onAudio(long timestamp,byte[] data)throws Exception{
        require(Math.abs(timestamp-us(outputAudioTick))<=2,"continuous AAC output timestamp");long start=outputAudioTick,end=start+data.length/2;outputAudioTick=end;
        observer.audio(start,data);
        long begin=Math.max(start,targetTick),finish=Math.min(end,validEndTick);
        if(finish>begin){byte[] kept=Arrays.copyOfRange(data,(int)(begin-start)*2,(int)(finish-start)*2);pcm.add(kept);pendingBytes+=kept.length;}bound();
    }
    private boolean output(MediaCodec codec,boolean isVideo)throws Exception{
        MediaCodec.BufferInfo info=new MediaCodec.BufferInfo();int out=codec.dequeueOutputBuffer(info,2000);
        if(out==MediaCodec.INFO_OUTPUT_FORMAT_CHANGED){
            if(!isVideo){MediaFormat f=codec.getOutputFormat();require(f.getInteger(MediaFormat.KEY_SAMPLE_RATE)==RATE&&f.getInteger(MediaFormat.KEY_CHANNEL_COUNT)==1,"native AAC output format");if(f.containsKey(MediaFormat.KEY_PCM_ENCODING))require(f.getInteger(MediaFormat.KEY_PCM_ENCODING)==AudioFormat.ENCODING_PCM_16BIT,"native PCM16");}return true;
        }
        if(out<0)return false;
        try{
            if(info.size>0&&(info.flags&MediaCodec.BUFFER_FLAG_CODEC_CONFIG)==0){
                if(isVideo){try(Image image=codec.getOutputImage(out)){require(image!=null,"native Image required");onVideo(info.presentationTimeUs,image);}}
                else{ByteBuffer b=codec.getOutputBuffer(out);require(b!=null&&info.size%2==0,"native PCM buffer");b.position(info.offset);b.limit(info.offset+info.size);byte[] d=new byte[info.size];b.get(d);onAudio(info.presentationTimeUs,d);}
            }
            if((info.flags&MediaCodec.BUFFER_FLAG_END_OF_STREAM)!=0){if(isVideo)videoEos=true;else audioEos=true;}
        }finally{codec.releaseOutputBuffer(out,false);}
        return true;
    }
    private void feed(MediaCodec codec,JSONArray packets,boolean isVideo,boolean last)throws Exception{
        int n=0;boolean eosQueued=false;long deadline=SystemClock.elapsedRealtime()+10000,idle=SystemClock.elapsedRealtime();
        while(SystemClock.elapsedRealtime()<deadline){
            boolean progress=false;
            if(n<packets.length()||last&&!eosQueued){
                int index=codec.dequeueInputBuffer(2000);
                if(index>=0){
                    ByteBuffer buf=codec.getInputBuffer(index);require(buf!=null,"codec input");buf.clear();
                    if(n<packets.length()){JSONObject p=packets.getJSONObject(n++);byte[] data=unhex(p.getString("data"));if(isVideo)data=annexB(data);require(data.length<=buf.remaining(),"native input bound");buf.put(data);codec.queueInputBuffer(index,0,data.length,p.getLong("timestamp"),0);}
                    else{codec.queueInputBuffer(index,0,0,0,MediaCodec.BUFFER_FLAG_END_OF_STREAM);eosQueued=true;}progress=true;
                }
            }
            if(output(codec,isVideo))progress=true;
            if(progress)idle=SystemClock.elapsedRealtime();
            if(n==packets.length()&&(last?(isVideo?videoEos:audioEos):SystemClock.elapsedRealtime()-idle>=75))return;
        }throw new IllegalStateException("native fragment decode deadline");
    }
    void admit(JSONObject p,boolean last)throws Exception{
        live();require(!finalAdmitted,"fragment after EOS");pump();
        require(pendingBytes/2+writtenTicks-lastHead<=RATE*11/10&&frames.size()<=20,"native backpressure before admission");
        JSONObject v=p.getJSONObject("video"),a=p.getJSONObject("audio");
        boolean switchVideo=!avcConfig.equals(v.getString("description"));
        require(aacConfig.equals(a.getString("description"))&&videoCodec.equals(v.getString("codec"))&&(!switchVideo||allowVideoRollover),"unsupported configuration switch");
        JSONArray vp=v.getJSONArray("packets"),ap=a.getJSONArray("packets");
        require(vp.length()>0&&vp.length()<=20&&ap.length()>0&&ap.length()<=50&&vp.getJSONObject(0).getBoolean("key"),"bounded independent fragment");
        require(Math.abs(vp.getJSONObject(0).getLong("timestamp")-nextVideoUs)<=1&&tick(ap.getJSONObject(0).getLong("timestamp"))==nextAudioTick,"discontinuous fragment timeline");
        long audioCursor=nextAudioTick;
        for(int i=0;i<ap.length();i++){
            JSONObject q=ap.getJSONObject(i);long at=tick(q.getLong("timestamp")),end=tick(q.getLong("timestamp")+q.getLong("duration"));require(at==audioCursor&&end>at&&end-at<=1024,"AAC input sample continuity");audioCursor=end;
        }
        if(switchVideo)rollVideo(v);nextAudioTick=audioCursor;
        JSONObject lastVideo=vp.getJSONObject(vp.length()-1);nextVideoUs=lastVideo.getLong("timestamp")+lastVideo.getLong("duration");
        feed(video,vp,true,last);feed(audio,ap,false,last);admissions++;finalAdmitted=last;pump();
    }
    /** Drain actual old decoder output (including any delayed frame) at the
     * already-validated independent sample boundary. Do not touch AAC,
     * AudioTrack, audio sample counters, frame leases or playback clock. */
    private void rollVideo(JSONObject next)throws Exception{
        require(allowVideoRollover&&!videoEos&&!finalAdmitted,"video rollover state");
        feed(video,new JSONArray(),true,true);
        require(videoEos,"old video decoder EOS");
        MediaCodec old=video;video=null;
        try{try{old.stop();}catch(RuntimeException ignored){}}finally{old.release();retiredVideoEpochs++;}
        videoEos=false;
        video=MediaCodec.createDecoderByType("video/avc");videoName=video.getName();
        video.configure(videoFormat(next),null,null,0);video.start();videoEpochs++;videoRollovers++;
        avcConfig=next.getString("description");
    }
    private void writeAvailable(){
        while(!pcm.isEmpty()){
            byte[] b=pcm.peek();int n=track.write(b,pendingOffset,b.length-pendingOffset,AudioTrack.WRITE_NON_BLOCKING);
            require(n>=0&&n%2==0,"AudioTrack nonblocking write "+n);if(n==0)return;pendingOffset+=n;pendingBytes-=n;writtenTicks+=n/2;
            if(pendingOffset==b.length){pcm.remove();pendingOffset=0;}
        }
    }
    void play()throws Exception{live();wanted=true;pump();}
    void pause()throws Exception{live();wanted=false;if(playing){track.pause();positionUs=clock("pause",head(),0).getLong("positionUs");playing=false;}waiting=false;}
    void pump()throws Exception{
        live();long h=head();writeAvailable();
        if(playing){
            positionUs=clock("sample",h,0).getLong("positionUs");
            if(!finalAdmitted&&pendingBytes==0&&writtenTicks-h<=2048){
                track.pause();positionUs=clock("pause",head(),0).getLong("positionUs");playing=false;waiting=true;waits++;
            }
        }
        if(wanted&&!playing&&writtenTicks-h>=4096){
            if(waiting)resumes++;waiting=false;
            // AudioTrack may advance by a device burst after pause. Re-anchor
            // at the actual absolute rendered sample, never discard that
            // advancement when restarting the shared clock.
            long startHead=head();
            positionUs=clock("seek",startHead,us(targetTick+startHead)).getLong("positionUs");
            clock("play",startHead,0);track.play();playing=true;
        }
        Map.Entry<Long,byte[]> current=frames.floorEntry(positionUs);
        if(current!=null){while(frames.firstKey()<current.getKey()){frames.pollFirstEntry();evictedFrames++;}}
        bound();
    }
    boolean canAdmit(){return pendingBytes/2+writtenTicks-lastHead<=RATE*8/10&&frames.size()<=20&&!finalAdmitted;}
    Bitmap frame(){Map.Entry<Long,byte[]> f=frames.floorEntry(positionUs);if(f==null||f.getKey()==lastDisplayed)return null;lastDisplayed=f.getKey();return drawFrame(f.getValue());}
    long displayedUs(){return lastDisplayed;}
    @Override public void close(){
        if(closed)return;closed=true;wanted=false;playing=false;waiting=false;
        try{if(track!=null){try{track.pause();track.flush();track.stop();}catch(RuntimeException ignored){}finally{track.release();track=null;}}}
        finally{try{if(video!=null){try{video.stop();}catch(RuntimeException ignored){}finally{video.release();video=null;retiredVideoEpochs++;}}}finally{if(audio!=null){try{audio.stop();}catch(RuntimeException ignored){}finally{audio.release();audio=null;}}frames.clear();pcm.clear();pendingBytes=0;}}
    }
    boolean released(){return closed&&track==null&&video==null&&audio==null&&frames.isEmpty()&&pcm.isEmpty()&&pendingBytes==0;}
}
