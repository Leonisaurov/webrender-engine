package com.aurora.runtime.smoketest;

import android.app.Activity;
import android.app.Instrumentation;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Rect;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioTrack;
import android.media.Image;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaFormat;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.Log;
import com.aurora.runtime.NativeQuickJsRuntime;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.ArrayList;
import java.util.List;
import java.util.TreeMap;

/** Finite native AVC/AAC MediaCodec qualification. No WebView, MediaExtractor,
 * MediaPlayer or MediaSource. Kept out of browser production and guest RPC. */
public final class PortableMediaInstrumentation extends Instrumentation {
    private static final int W=160,H=96,RATE=44100,MAX_BYTES=2*1024*1024;
    private static final String TAG="AuroraPortableMedia";
    private static void require(boolean ok,String reason) { if(!ok)throw new AssertionError(reason); }
    private byte[] asset(String name) throws Exception {
        try(InputStream in=getContext().getAssets().open("native-media/"+name);ByteArrayOutputStream out=new ByteArrayOutputStream()){
            byte[] b=new byte[8192];for(int n;(n=in.read(b))!=-1;){out.write(b,0,n);require(out.size()<=MAX_BYTES,"fixture budget");}return out.toByteArray();
        }
    }
    private static String hex(byte[] b){char[] s=new char[b.length*2],digits="0123456789abcdef".toCharArray();for(int i=0;i<b.length;i++){s[2*i]=digits[(b[i]&255)>>4];s[2*i+1]=digits[b[i]&15];}return new String(s);}
    private static byte[] unhex(String s){require(s.length()%2==0&&s.length()<=MAX_BYTES*2,"hex budget");byte[] b=new byte[s.length()/2];for(int i=0;i<b.length;i++){int h=Character.digit(s.charAt(2*i),16),l=Character.digit(s.charAt(2*i+1),16);require(h>=0&&l>=0,"hex syntax");b[i]=(byte)((h<<4)|l);}return b;}
    private static JSONObject eval(NativeQuickJsRuntime rt,String s) throws Exception{return new JSONObject(rt.evaluate(s,"native-portable-media.js",3000));}
    private static void startCode(ByteArrayOutputStream out){out.write(0);out.write(0);out.write(0);out.write(1);}
    private static byte[] nalConfig(byte[] avcc,int[] cursor,int count)throws Exception{
        ByteArrayOutputStream out=new ByteArrayOutputStream();int at=cursor[0];require(count>0&&count<=16,"AVC parameter sets");
        for(int i=0;i<count;i++){require(at+2<=avcc.length,"truncated AVC parameter set");int n=((avcc[at]&255)<<8)|(avcc[at+1]&255);at+=2;require(n>0&&at+n<=avcc.length,"AVC parameter set length");startCode(out);out.write(avcc,at,n);at+=n;}cursor[0]=at;return out.toByteArray();
    }
    private static byte[] annexB(byte[] packet)throws Exception{
        ByteBuffer in=ByteBuffer.wrap(packet).order(ByteOrder.BIG_ENDIAN);ByteArrayOutputStream out=new ByteArrayOutputStream();
        while(in.hasRemaining()){require(in.remaining()>=4,"truncated NAL length");int n=in.getInt();require(n>0&&n<=in.remaining(),"invalid NAL size");startCode(out);out.write(packet,in.position(),n);in.position(in.position()+n);}return out.toByteArray();
    }
    private static MediaFormat videoFormat(JSONObject p)throws Exception{
        byte[] d=unhex(p.getString("description"));require(d.length>=7&&d[0]==1&&(d[4]&3)==3&&p.getString("codec").startsWith("avc1."),"unsupported AVC length/config");
        int[] c={6};byte[] sps=nalConfig(d,c,d[5]&31);require(c[0]<d.length,"PPS count missing");int count=d[c[0]++]&255;byte[] pps=nalConfig(d,c,count);
        MediaFormat fmt=MediaFormat.createVideoFormat("video/avc",W,H);fmt.setInteger(MediaFormat.KEY_COLOR_FORMAT,MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible);
        fmt.setByteBuffer("csd-0",ByteBuffer.wrap(sps));fmt.setByteBuffer("csd-1",ByteBuffer.wrap(pps));return fmt;
    }
    private static MediaFormat audioFormat(JSONObject p)throws Exception{
        require(p.getInt("rate")==RATE&&p.getString("codec").equals("mp4a.40.2"),"unsupported native AAC config");
        MediaFormat fmt=MediaFormat.createAudioFormat("audio/mp4a-latm",RATE,1);fmt.setInteger(MediaFormat.KEY_AAC_PROFILE,MediaCodecInfo.CodecProfileLevel.AACObjectLC);
        fmt.setInteger(MediaFormat.KEY_PCM_ENCODING,AudioFormat.ENCODING_PCM_16BIT);fmt.setByteBuffer("csd-0",ByteBuffer.wrap(unhex(p.getString("description"))));return fmt;
    }
    private static byte[] imageYuv(Image image){
        Rect crop=image.getCropRect();require(crop.width()==W&&crop.height()==H&&image.getPlanes().length==3,"actual Image dimensions/planes");
        byte[] yuv=new byte[W*H*3/2];int off=0;
        for(int i=0;i<3;i++){Image.Plane p=image.getPlanes()[i];ByteBuffer b=p.getBuffer();int row=p.getRowStride(),pix=p.getPixelStride(),scale=i==0?1:2;int base=b.position()+crop.top/scale*row+crop.left/scale*pix;
            for(int y=0;y<H/scale;y++)for(int x=0;x<W/scale;x++)yuv[off++]=b.get(base+y*row+x*pix);
        }return yuv;
    }
    private static final class Decoded {
        final TreeMap<Long,byte[]> frames=new TreeMap<>();
        final ByteArrayOutputStream pcm=new ByteArrayOutputStream();
        String codec;int outputs=0;boolean released=false;
    }
    private static Decoded decode(JSONObject plan,boolean video)throws Exception{
        Decoded d=new Decoded();JSONArray packets=plan.getJSONArray("packets");require(packets.length()>0&&packets.length()<=512,"packet bound");
        MediaFormat fmt=video?videoFormat(plan):audioFormat(plan);MediaCodec codec=MediaCodec.createDecoderByType(video?"video/avc":"audio/mp4a-latm");d.codec=codec.getName();
        boolean started=false,eosQueued=false,eos=false;int sent=0;long until=SystemClock.elapsedRealtime()+30_000;
        try{
            codec.configure(fmt,null,null,0);codec.start();started=true;
            MediaCodec.BufferInfo info=new MediaCodec.BufferInfo();
            while(!eos&&SystemClock.elapsedRealtime()<until){
                if(!eosQueued){
                    int input=codec.dequeueInputBuffer(2000);
                    if(input>=0){ByteBuffer buf=codec.getInputBuffer(input);require(buf!=null,"codec input buffer");buf.clear();
                        if(sent<packets.length()){JSONObject pkt=packets.getJSONObject(sent++);byte[] b=unhex(pkt.getString("data"));if(video)b=annexB(b);require(b.length<=buf.remaining(),"input buffer cap");buf.put(b);
                            codec.queueInputBuffer(input,0,b.length,pkt.getLong("timestamp"),0);
                        }else{codec.queueInputBuffer(input,0,0,0,MediaCodec.BUFFER_FLAG_END_OF_STREAM);eosQueued=true;}
                    }
                }
                int output=codec.dequeueOutputBuffer(info,2000);
                if(output==MediaCodec.INFO_OUTPUT_FORMAT_CHANGED){MediaFormat f=codec.getOutputFormat();if(!video){require(f.getInteger(MediaFormat.KEY_SAMPLE_RATE)==RATE&&f.getInteger(MediaFormat.KEY_CHANNEL_COUNT)==1,"actual audio format");if(f.containsKey(MediaFormat.KEY_PCM_ENCODING))require(f.getInteger(MediaFormat.KEY_PCM_ENCODING)==AudioFormat.ENCODING_PCM_16BIT,"actual PCM16 format");}}
                else if(output>=0){try{
                    if(info.size>0&&(info.flags&MediaCodec.BUFFER_FLAG_CODEC_CONFIG)==0){
                        if(video){try(Image image=codec.getOutputImage(output)){require(image!=null,"MediaCodec did not expose native YUV Image");require(d.frames.put(info.presentationTimeUs,imageYuv(image))==null,"duplicate video timestamp");require(d.frames.size()<=60,"finite frame bound");}}
                        else {ByteBuffer b=codec.getOutputBuffer(output);require(b!=null&&info.size%2==0,"PCM buffer");long expected=Math.round(d.pcm.size()/2.0*1e6/RATE);require(Math.abs(info.presentationTimeUs-expected)<=2,"AAC output timestamp discontinuity "+info.presentationTimeUs+" expected "+expected);b.position(info.offset);b.limit(info.offset+info.size);byte[] data=new byte[info.size];b.get(data);d.pcm.write(data);require(d.pcm.size()<=MAX_BYTES,"PCM cap");}
                        d.outputs++;
                    }
                    eos=(info.flags&MediaCodec.BUFFER_FLAG_END_OF_STREAM)!=0;
                }finally{codec.releaseOutputBuffer(output,false);}}
            }
            require(eos&&sent==packets.length(),"native decoder EOS or input deadline");
        }finally{try{if(started)codec.stop();}finally{codec.release();d.released=true;}}
        return d;
    }
    private static int clamp(int a){return Math.max(0,Math.min(255,a));}
    private static Bitmap drawFrame(byte[] b){
        int[] argb=new int[W*H];for(int y=0;y<H;y++)for(int x=0;x<W;x++){int p=y*W+x,q=y/2*(W/2)+x/2,c=Math.max(0,(b[p]&255)-16),u=(b[W*H+q]&255)-128,v=(b[W*H+W*H/4+q]&255)-128;argb[p]=0xff000000|clamp((298*c+409*v+128)>>8)<<16|clamp((298*c-100*u-208*v+128)>>8)<<8|clamp((298*c+516*u+128)>>8);}
        Bitmap source=Bitmap.createBitmap(argb,W,H,Bitmap.Config.ARGB_8888),dest=Bitmap.createBitmap(W,H,Bitmap.Config.ARGB_8888);Canvas c=new Canvas(dest);c.drawBitmap(source,0,0,new Paint());source.recycle();return dest;
    }
    private static JSONObject tick(NativeQuickJsRuntime rt,String op,long us,long target,JSONArray ts)throws Exception{return eval(rt,"nativeMediaTick("+JSONObject.quote(op)+","+us+","+target+","+ts+")");}
    private static AudioTrack track(byte[] pcm,int offset,int length){
        AudioTrack t=new AudioTrack.Builder().setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build()).setAudioFormat(new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(RATE).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build()).setTransferMode(AudioTrack.MODE_STATIC).setBufferSizeInBytes(length).build();
        try{require(t.getState()==AudioTrack.STATE_NO_STATIC_DATA||t.getState()==AudioTrack.STATE_INITIALIZED,"AudioTrack creation state="+t.getState());require(t.write(pcm,offset,length)==length,"AudioTrack full write");require(t.getState()==AudioTrack.STATE_INITIALIZED,"AudioTrack initialization after static write");return t;}catch(Throwable e){t.release();throw e;}
    }
    private static int waitHead(AudioTrack t,int min){
        long deadline=SystemClock.elapsedRealtime()+5000;int head;do{head=t.getPlaybackHeadPosition();if(head>=min)return head;SystemClock.sleep(10);}while(SystemClock.elapsedRealtime()<deadline);throw new AssertionError("AudioTrack did not advance: "+head);
    }
    private static long us(int ticks){return Math.round(ticks*1e6/RATE);}
    @Override public void onCreate(Bundle args){super.onCreate(args);start();}
    @Override public void onStart(){
        Bundle result=new Bundle();
        try(NativeQuickJsRuntime rt=new NativeQuickJsRuntime()){
            rt.evaluate(new String(asset("demux.js"),StandardCharsets.UTF_8),"portable-demux.js",3000);
            byte[] program=asset("program.mp4");ByteBuffer raw=ByteBuffer.wrap(program).order(ByteOrder.BIG_ENDIAN);List<Integer> moofs=new ArrayList<>();
            for(int p=0;p<program.length;){require(p+8<=program.length,"fixture box");int len=raw.getInt(p);require(len>=8&&p+len<=program.length,"fixture box size");if(raw.getInt(p+4)==0x6d6f6f66)moofs.add(p);p+=len;}
            require(moofs.size()==3,"three actual fMP4 fragments");byte[] init=Arrays.copyOfRange(program,0,moofs.get(0));
            rt.evaluate("nativeMediaInit("+JSONObject.quote(hex(init))+")","native-init.js",3000);
            JSONObject refusals=eval(rt,"nativeMediaRefusals("+JSONObject.quote(hex(init))+")");require(refusals.getBoolean("unsupported")&&refusals.getBoolean("encrypted"),"unsupported codec/DRM refusal");
            for(int i=0;i<moofs.size();i++){int end=i+1<moofs.size()?moofs.get(i+1):program.length;JSONObject a=eval(rt,"nativeMediaAppend("+JSONObject.quote(hex(Arrays.copyOfRange(program,moofs.get(i),end)))+")");require(a.getInt("added")>0&&a.getInt("discarded")==0,"real fragment timeline admission");}
            JSONObject plan=eval(rt,"nativeMediaPlan()");Decoded video=decode(plan.getJSONObject("video"),true),audio=decode(plan.getJSONObject("audio"),false);require(video.released&&audio.released,"decoder cleanup");
            byte[] refYuv=asset("video-reference.yuv"),refPcm=asset("audio-reference.pcm"),pcm=audio.pcm.toByteArray();JSONArray refTs=new JSONObject(new String(asset("video-reference.json"),StandardCharsets.UTF_8)).getJSONArray("frames");
            require(video.frames.size()==45&&refTs.length()==45&&refYuv.length==45*W*H*3/2,"exact decoded frame count");long squared=0,total=0;int maxPixel=0,frameIndex=0;JSONArray ts=new JSONArray();
            for(java.util.Map.Entry<Long,byte[]> f:video.frames.entrySet()){long expected=Math.round(Double.parseDouble(refTs.getJSONObject(frameIndex).getString("best_effort_timestamp_time"))*1e6);require(Math.abs(f.getKey()-expected)<=1,"independent FFprobe video timestamp");ts.put(f.getKey());byte[] b=f.getValue();for(int j=0;j<b.length;j++){int e=Math.abs((b[j]&255)-(refYuv[frameIndex*b.length+j]&255));maxPixel=Math.max(maxPixel,e);squared+=(long)e*e;total++;}frameIndex++;}
            double pixelRms=Math.sqrt((double)squared/total);require(maxPixel<=4&&pixelRms<=.5,"decoded native YUV mismatch max="+maxPixel+" rms="+pixelRms);
            int valid=plan.getInt("validPcm");require(pcm.length==refPcm.length&&valid>RATE*2&&valid*2<=pcm.length,"PCM count/padding "+pcm.length+" vs "+refPcm.length+" valid "+valid);
            ByteBuffer act=ByteBuffer.wrap(pcm).order(ByteOrder.LITTLE_ENDIAN),ref=ByteBuffer.wrap(refPcm).order(ByteOrder.LITTLE_ENDIAN);double sum=0,dot=0,aa=0,bb=0,maxAudio=0;
            for(int i=0;i<valid;i++){double a=act.getShort()/32768.0,b=ref.getShort()/32768.0,e=a-b;sum+=e*e;dot+=a*b;aa+=a*a;bb+=b*b;maxAudio=Math.max(maxAudio,Math.abs(e));}
            double rms=Math.sqrt(sum/valid),corr=dot/Math.sqrt(aa*bb);require(rms<.002&&maxAudio<.03&&corr>.995,"native PCM waveform mismatch rms="+rms+" max="+maxAudio+" corr="+corr);
            Log.i(TAG,"AURORA_NATIVE_DECODE_ORACLE_OK frames="+video.frames.size()+" yuvBytes="+total+" pixelMax="+maxPixel+" pixelRms="+pixelRms+" pcmSamples="+pcm.length/2+" pcmRms="+rms+" pcmMax="+maxAudio+" correlation="+corr+" codecs="+video.codec+","+audio.codec);
            long duration=plan.getLong("durationUs");eval(rt,"nativeMediaClock("+duration+")");AudioTrack t=track(pcm,0,valid*2);long firstPos,pausedPos,seekPos;int canvasPixel;
            try{
                tick(rt,"play",0,0,ts);t.play();int head=waitHead(t,RATE/4);JSONObject play=tick(rt,"sample",us(head),0,ts);firstPos=play.getLong("positionUs");require(firstPos>=250000&&play.getInt("index")>=0,"real audio clock");
                t.pause();int h=t.getPlaybackHeadPosition();JSONObject paused=tick(rt,"pause",us(h),0,ts);pausedPos=paused.getLong("positionUs");SystemClock.sleep(100);require(tick(rt,"sample",us(t.getPlaybackHeadPosition()),0,ts).getLong("positionUs")==pausedPos,"paused clock");t.stop();
            }finally{t.release();}
            // Retained finite seek, new AudioTrack epoch at exact 1.4s. Native
            // decoder is not restarted for retained samples, no platform seek.
            int target=RATE*14/10;long targetUs=us(target);AudioTrack seek=track(pcm,target*2,(valid-target)*2);
            try{
                eval(rt,"nativeMediaClock("+duration+")");JSONObject at=tick(rt,"seek",0,targetUs,ts);seekPos=at.getLong("positionUs");require(seekPos==targetUs,"exact retained seek");int idx=at.getInt("index");long selected=ts.getLong(idx);require(selected<=targetUs&&targetUs-selected<=70000,"selected video at seek");
                Bitmap bitmap=drawFrame(video.frames.get(selected));try{canvasPixel=bitmap.getPixel(30,30);require(bitmap.getWidth()==W&&bitmap.getHeight()==H&&canvasPixel!=0,"actual native Canvas output");}finally{bitmap.recycle();}
                tick(rt,"play",0,0,ts);seek.play();int head=waitHead(seek,RATE/8);JSONObject resumed=tick(rt,"sample",us(head),0,ts);require(resumed.getLong("positionUs")>=targetUs+125000,"seek playback audio resumes");seek.pause();seek.stop();
                require(tick(rt,"dispose",us(head),0,ts).getString("state").equals("disposed"),"clock disposed");
            }finally{seek.release();}
            JSONObject evidence=new JSONObject().put("source","native-quickjs-shared-fmp4").put("device",android.os.Build.MODEL).put("sdk",android.os.Build.VERSION.SDK_INT).put("videoDecoder",video.codec).put("audioDecoder",audio.codec).put("fragments",moofs.size()).put("videoFrames",video.frames.size()).put("comparedYuvBytes",total).put("maxPixelDifference",maxPixel).put("pixelRms",pixelRms).put("decodedPcmSamples",pcm.length/2).put("validComparedPcmSamples",valid).put("pcmRmsError",rms).put("pcmMaxError",maxAudio).put("pcmCorrelation",corr).put("firstAudioClockUs",firstPos).put("pausedUs",pausedPos).put("seekUs",seekPos).put("canvasPixel",Integer.toHexString(canvasPixel)).put("decoderReleased",true).put("audioTracksReleased",true).put("refusals",refusals).put("timelineStats",plan.getJSONObject("stats"));
            String line=evidence.toString();Log.i(TAG,"AURORA_NATIVE_PORTABLE_MEDIA_OK "+line);result.putString("portableMedia",line);finish(Activity.RESULT_OK,result);
        }catch(Throwable e){Log.e(TAG,"Native portable media failure",e);result.putString("failure",e.toString());finish(Activity.RESULT_CANCELED,result);}
    }
}
