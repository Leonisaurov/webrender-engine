package com.aurora.runtime.smoketest;

import static com.aurora.runtime.smoketest.NativePortableMediaAdapter.*;
import android.app.Activity;
import android.app.Instrumentation;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Rect;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.Base64;
import android.util.Log;
import android.view.View;
import com.aurora.runtime.NativeQuickJsRuntime;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public final class PortableRollingMediaInstrumentation extends Instrumentation {
    private static final String TAG="AuroraRollingMedia";
    private byte[] asset(String file)throws Exception{
        try(InputStream in=getContext().getAssets().open("native-media/"+file);ByteArrayOutputStream out=new ByteArrayOutputStream()){
            byte[] b=new byte[8192];for(int n;(n=in.read(b))!=-1;){out.write(b,0,n);require(out.size()<=16*1024*1024,"fixture file bound");}return out.toByteArray();
        }
    }
    private static JSONObject eval(NativeQuickJsRuntime rt,String s)throws Exception{return new JSONObject(rt.evaluate(s,"rolling-test.js",3000));}
    private static final class Program{
        final byte[] init,bytes;final List<Integer> offsets=new ArrayList<>();int actualFetches;
        Program(byte[] bytes){this.bytes=bytes;ByteBuffer b=ByteBuffer.wrap(bytes).order(ByteOrder.BIG_ENDIAN);for(int p=0;p<bytes.length;){require(p+8<=bytes.length,"fixture truncated");int n=b.getInt(p);require(n>=8&&p+n<=bytes.length,"fixture box size");if(b.getInt(p+4)==0x6d6f6f66)offsets.add(p);p+=n;}init=Arrays.copyOfRange(bytes,0,offsets.get(0));}
        JSONObject plan(NativeQuickJsRuntime rt,int i)throws Exception{
            actualFetches++;int end=i+1<offsets.size()?offsets.get(i+1):bytes.length;byte[] fragment=Arrays.copyOfRange(bytes,offsets.get(i),end);
            rt.evaluate("nativeMediaInit("+JSONObject.quote(hex(init))+")","rolling-init.js",3000);
            JSONObject a=eval(rt,"nativeMediaAppend("+JSONObject.quote(hex(fragment))+")");require(a.getInt("added")>0&&a.getInt("discarded")==0,"fragment admission");
            return eval(rt,"nativeMediaPlan()");
        }
    }
    private static final class Oracle implements NativePortableMediaSession.Observer {
        final byte[] video,pcm;final Map<Long,Integer> frameIndices=new HashMap<>();final long targetTick;
        int frames,comparedPcm,maxPixel;long yuvBytes;double squared,maxAudio,dot,aa,bb;
        Oracle(byte[] v,byte[] a,JSONArray times,long target)throws Exception{
            this.video=v;pcm=a;targetTick=target;for(int i=0;i<times.length();i++)frameIndices.put(Math.round(Double.parseDouble(times.getJSONObject(i).getString("best_effort_timestamp_time"))*1e6),i);
        }
        @Override public void video(long pts,byte[] yuv){Integer i=frameIndices.get(pts);if(i==null)i=frameIndices.get(pts-1);if(i==null)i=frameIndices.get(pts+1);require(i!=null,"unknown FFprobe frame timestamp "+pts);for(int j=0;j<yuv.length;j++)maxPixel=Math.max(maxPixel,Math.abs((yuv[j]&255)-(video[i*yuv.length+j]&255)));frames++;yuvBytes+=yuv.length;}
        @Override public void audio(long start,byte[] data){ByteBuffer a=ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN),r=ByteBuffer.wrap(pcm).order(ByteOrder.LITTLE_ENDIAN);for(int j=0;j<data.length/2;j++){long index=start+j;double v=a.getShort()/32768.0;if(index<targetTick)continue;require(index<pcm.length/2,"PCM oracle overflow");double b=r.getShort((int)index*2)/32768.0,e=v-b;squared+=e*e;dot+=v*b;aa+=v*v;bb+=b*b;maxAudio=Math.max(maxAudio,Math.abs(e));comparedPcm++;}}
        JSONObject report()throws Exception{double rms=Math.sqrt(squared/comparedPcm),corr=dot/Math.sqrt(aa*bb);require(frames>0&&maxPixel==0&&comparedPcm>1000&&rms<.002&&maxAudio<.03&&corr>.995,"rolling A/V oracle maxPixel="+maxPixel+" rms="+rms+" maxAudio="+maxAudio+" corr="+corr);return new JSONObject().put("frames",frames).put("yuvBytes",yuvBytes).put("maxPixelDifference",maxPixel).put("comparedPcm",comparedPcm).put("pcmRmsError",rms).put("pcmMaxError",maxAudio).put("pcmCorrelation",corr);}
    }
    private static final class Screen extends View {
        Bitmap bitmap;volatile int draws;Screen(Activity a){super(a);setBackgroundColor(0xff000000);}
        void replace(Bitmap b){if(bitmap!=null)bitmap.recycle();bitmap=b;invalidate();}
        @Override protected void onDraw(Canvas canvas){super.onDraw(canvas);if(bitmap!=null){canvas.drawBitmap(bitmap,null,new Rect(0,0,getWidth(),getHeight()),new Paint());draws++;}}
    }
    private Screen screen;
    private void render(NativePortableMediaSession player){Bitmap b=player.frame();if(b!=null)runOnMainSync(()->screen.replace(b));}
    private void awaitPlay(NativePortableMediaSession player,long target)throws Exception{
        long until=SystemClock.elapsedRealtime()+7000;while(player.positionUs()<target&&SystemClock.elapsedRealtime()<until){player.pump();render(player);SystemClock.sleep(10);}require(player.positionUs()>=target,"actual audio-clock progress "+player.debug()+" target "+target);
    }
    private void awaitWaiting(NativePortableMediaSession player)throws Exception{
        long until=SystemClock.elapsedRealtime()+5000;while(!player.waiting()&&SystemClock.elapsedRealtime()<until){player.pump();render(player);SystemClock.sleep(10);}require(player.waiting(),"actual rebuffer wait");
        long held=player.positionUs();SystemClock.sleep(150);player.pump();require(player.positionUs()==held,"rebuffer clock moved");
    }
    private void awaitAdmit(NativePortableMediaSession player)throws Exception{
        long until=SystemClock.elapsedRealtime()+5000;while(!player.canAdmit()&&SystemClock.elapsedRealtime()<until){player.pump();render(player);SystemClock.sleep(10);}require(player.canAdmit(),"bounded admission window");
    }
    private JSONObject status(NativePortableMediaSession p)throws Exception{return new JSONObject().put("admissions",p.admissions).put("highFrames",p.highFrames).put("highPcmTicks",p.highPcmTicks).put("evictedFrames",p.evictedFrames).put("waits",p.waits).put("resumes",p.resumes).put("clockUs",p.positionUs()).put("videoDecoder",p.videoName).put("audioDecoder",p.audioName);}
    @Override public void onCreate(Bundle args){super.onCreate(args);start();}
    @Override public void onStart(){
        Bundle result=new Bundle();Activity activity=null;
        try(NativeQuickJsRuntime rt=new NativeQuickJsRuntime()){
            rt.evaluate(new String(asset("demux.js"),StandardCharsets.UTF_8),"rolling-demux.js",3000);
            Program program=new Program(asset("rolling.mp4"));require(program.offsets.size()>=6,"six plus fragments");
            byte[] yuv=asset("rolling-reference.yuv"),pcm=asset("rolling-reference.pcm");JSONArray times=new JSONObject(new String(asset("rolling-reference.json"),StandardCharsets.UTF_8)).getJSONArray("frames");
            long duration=program.plan(rt,program.offsets.size()-1).getLong("durationUs"); // metadata-only last-fragment plan, not decoded
            require(duration>5_900_000&&duration<7_000_000,"long fixture duration");
            Intent intent=new Intent(Intent.ACTION_MAIN);intent.setClassName(getTargetContext(),"dev.aurora.browser.MainActivity");intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity=startActivitySync(intent);final Activity a=activity;runOnMainSync(()->{screen=new Screen(a);a.setContentView(screen);});waitForIdleSync();
            Oracle oracle=new Oracle(yuv,pcm,times,0);JSONObject first=program.plan(rt,0),forward;
            try(NativePortableMediaSession player=new NativePortableMediaSession(rt,first,0,duration,oracle)){
                player.admit(first,false);require(player.admissions==1&&program.actualFetches==2,"play before remaining fragments");
                player.play();awaitPlay(player,250000);require(screen.draws>0,"visible actual Canvas draw");
                player.pause();long held=player.positionUs();SystemClock.sleep(100);player.pump();require(player.positionUs()==held,"explicit paused clock");player.play();
                for(int i=1;i<program.offsets.size();i++){
                    if(i==1||i==4)awaitWaiting(player);else awaitAdmit(player);
                    player.admit(program.plan(rt,i),i==program.offsets.size()-1);render(player);
                }
                long deadline=SystemClock.elapsedRealtime()+8000;while(!player.ended()&&SystemClock.elapsedRealtime()<deadline){player.pump();render(player);SystemClock.sleep(10);}
                require(player.ended()&&player.admissions==program.offsets.size()&&player.waits>=2&&player.resumes>=2&&player.evictedFrames>=times.length()-2,"rolling EOS, rebuffer and eviction");
                require(oracle.frames==times.length()&&oracle.comparedPcm==pcm.length/2,"all forward decoded frames and samples");
                long expectedEnd=NativePortableMediaSession.us((long)Math.floor(duration*RATE/1e6));
                require(Math.abs(player.positionUs()-expectedEnd)<=1,"audio-clock end mismatch "+player.positionUs()+" expected "+expectedEnd);
                forward=status(player).put("oracle",oracle.report());player.close();require(player.released(),"first generation release");boolean refused=false;try{player.admit(first,false);}catch(IllegalStateException e){refused=true;}require(refused,"stale post-navigation admission rejected");
            }
            // New session generation refetches the independent preceding fragment
            // and target fragment only; old decoder and AudioTrack are closed.
            long targetTick=RATE*24/10;int previous=1,index=2;
            Oracle after=new Oracle(yuv,pcm,times,targetTick);JSONObject preroll=program.plan(rt,previous),seek;
            try(NativePortableMediaSession player=new NativePortableMediaSession(rt,preroll,targetTick,duration,after)){
                player.admit(preroll,false);player.admit(program.plan(rt,index),false);
                require(player.positionUs()==NativePortableMediaSession.us(targetTick),"exact refetched seek before playback");
                player.play();awaitPlay(player,2600000);require(player.displayedUs()>=2400000-70000&&player.displayedUs()<=player.positionUs(),"seek selects actual target frames");
                waitForIdleSync();Bitmap shot=getUiAutomation().takeScreenshot();require(shot!=null,"display screenshot");try{
                    Bitmap tiny=Bitmap.createScaledBitmap(shot,320,Math.max(1,(int)(shot.getHeight()*320.0/shot.getWidth())),false);try(ByteArrayOutputStream enc=new ByteArrayOutputStream()){require(tiny.compress(Bitmap.CompressFormat.PNG,100,enc),"screenshot encode");result.putString("rollingScreenshot",Base64.encodeToString(enc.toByteArray(),Base64.NO_WRAP));}finally{if(tiny!=shot)tiny.recycle();}
                }finally{shot.recycle();}
                seek=status(player).put("oracle",after.report());player.close();require(player.released(),"seek navigation/stop release");
            }
            require(program.actualFetches==program.offsets.size()+3,"only bounded preceding/target fragment refetch");
            JSONObject evidence=new JSONObject().put("forward",forward).put("seek",seek).put("fixtureFragments",program.offsets.size()).put("metadataAndFragmentReads",program.actualFetches).put("durationUs",duration).put("visibleDraws",screen.draws).put("oldGenerationReleased",true).put("seekGenerationReleased",true).put("staleAdmissionRejected",true);
            result.putString("rollingMedia",evidence.toString());Log.i(TAG,"AURORA_NATIVE_ROLLING_MEDIA_OK "+evidence);finish(Activity.RESULT_OK,result);
        }catch(Throwable error){Log.e(TAG,"rolling media failure",error);result.putString("failure",error.toString());finish(Activity.RESULT_CANCELED,result);}
        finally{if(activity!=null){Activity a=activity;runOnMainSync(()->{if(screen!=null&&screen.bitmap!=null){screen.bitmap.recycle();screen.bitmap=null;}a.finish();});}}
    }
}
