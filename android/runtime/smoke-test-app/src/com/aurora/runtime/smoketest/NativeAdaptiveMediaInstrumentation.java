package com.aurora.runtime.smoketest;

import static com.aurora.runtime.smoketest.NativePortableMediaAdapter.*;
import android.app.Activity;
import android.app.Instrumentation;
import android.content.Intent;
import android.graphics.*;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.Log;
import android.view.View;
import com.aurora.runtime.NativeQuickJsRuntime;
import org.json.*;
import java.io.*;
import java.net.URI;
import java.nio.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.TimeUnit;

/** Isolated native video-only rollover proof; not a browser ABR backend. */
public final class NativeAdaptiveMediaInstrumentation extends Instrumentation {
    private static final String TAG="AuroraAdaptiveMedia",ORIGIN="http://127.0.0.1:4187";
    private String format="hls";private Activity activity;private Screen screen;private long lastClock=0;private int heldWaitSamples=0;
    private byte[] asset(String name)throws Exception{try(InputStream in=getContext().getAssets().open("native-media/adaptive/"+name);ByteArrayOutputStream out=new ByteArrayOutputStream()){byte[] b=new byte[8192];for(int n;(n=in.read(b))!=-1;){out.write(b,0,n);require(out.size()<=16*1024*1024,"adaptive fixture cap");}return out.toByteArray();}}
    private static String eval(NativeQuickJsRuntime rt,String s)throws Exception{return rt.evaluate(s,"adaptive-native.js",3000);}
    private static JSONObject obj(NativeQuickJsRuntime rt,String s)throws Exception{return new JSONObject(eval(rt,s));}
    private static String path(String url){URI u=URI.create(url);require("http".equals(u.getScheme())&&"127.0.0.1".equals(u.getHost())&&u.getPort()==4187&&u.getRawQuery()==null&&u.getRawFragment()==null&&u.getUserInfo()==null,"fixed adaptive manifest origin");String p=u.getRawPath();require(Arrays.asList("/media/adaptive-master.m3u8","/media/adaptive-low.m3u8","/media/adaptive-high.m3u8","/media/adaptive.mpd","/media/adaptive-low.mp4","/media/adaptive-high.mp4").contains(p),"fixed adaptive resource");return p;}
    private static String text(NativeIndexedMediaHttp http,String uri)throws Exception{return new String(http.get(path(uri),null,256*1024),StandardCharsets.UTF_8);}
    private static byte[] range(NativeIndexedMediaHttp http,String uri,JSONObject r)throws Exception{return http.get(path(uri),r,MAX_BYTES/2);}
    private static JSONObject packetPlan(NativeQuickJsRuntime rt,byte[] init,byte[] fragment)throws Exception{eval(rt,"nativeMediaInit("+JSONObject.quote(hex(init))+")");JSONObject a=obj(rt,"nativeMediaAppend("+JSONObject.quote(hex(fragment))+")");require(a.getInt("added")>0&&a.getInt("discarded")==0,"native adaptive actual fragment");return obj(rt,"nativeMediaPlan()");}
    private static String audioHash(JSONObject p)throws Exception{MessageDigest h=MessageDigest.getInstance("SHA-256");JSONArray packets=p.getJSONObject("audio").getJSONArray("packets");for(int n=0;n<packets.length();n++){byte[] data=unhex(packets.getJSONObject(n).getString("data"));h.update(ByteBuffer.allocate(4).putInt(data.length).array());h.update(data);}return hex(h.digest());}
    private static void audioIdentity(JSONObject p,JSONObject expected,JSONObject audioConfig)throws Exception{
        JSONArray a=p.getJSONObject("audio").getJSONArray("packets");require(p.getJSONObject("audio").getString("description").equals(audioConfig.getString("audioConfig"))&&a.length()==expected.getInt("audioPackets")&&audioHash(p).equals(expected.getString("audioHash")),"same-audio packet identity refused");
        require(Math.round(a.getJSONObject(0).getLong("timestamp")*RATE/1e6)==expected.getLong("audioStartTick")&&Math.round((a.getJSONObject(a.length()-1).getLong("timestamp")+a.getJSONObject(a.length()-1).getLong("duration"))*RATE/1e6)==expected.getLong("audioEndTick"),"same-audio sample clock");
    }
    private final class Screen extends View{
        Bitmap bitmap;volatile int draws;Screen(Activity a){super(a);setBackgroundColor(0xff000000);}
        void replace(Bitmap b){if(bitmap!=null)bitmap.recycle();bitmap=b;invalidate();}
        @Override protected void onDraw(Canvas c){super.onDraw(c);if(bitmap!=null){c.drawBitmap(bitmap,null,new Rect(0,0,getWidth(),getHeight()),new Paint());draws++;}}
    }
    private String screenshot()throws Exception{Bitmap shot=getUiAutomation().takeScreenshot();require(shot!=null,"actual adaptive native screenshot");try{Bitmap small=Bitmap.createScaledBitmap(shot,320,Math.max(1,(int)(shot.getHeight()*320.0/shot.getWidth())),false);try(ByteArrayOutputStream bytes=new ByteArrayOutputStream()){require(small.compress(Bitmap.CompressFormat.PNG,100,bytes),"adaptive screenshot PNG");return android.util.Base64.encodeToString(bytes.toByteArray(),android.util.Base64.NO_WRAP);}finally{if(small!=shot)small.recycle();}}finally{shot.recycle();}}
    private void pump(NativePortableMediaSession p)throws Exception{
        p.pump();long clock=p.positionUs();require(clock>=lastClock,"nonmonotonic adaptive audio clock");if(p.waiting()&&clock==lastClock)heldWaitSamples++;lastClock=clock;
        Bitmap b=p.frame();if(b!=null)runOnMainSync(()->screen.replace(b));
    }
    private void ready(NativePortableMediaSession p)throws Exception{long end=SystemClock.elapsedRealtime()+8000;while(!p.canAdmit()&&SystemClock.elapsedRealtime()<end){pump(p);SystemClock.sleep(10);}require(p.canAdmit(),"adaptive backpressure deadline");}
    private static Object ref(NativePortableMediaSession p,String name)throws Exception{java.lang.reflect.Field f=p.getClass().getDeclaredField(name);f.setAccessible(true);return f.get(p);}
    private static final class Oracle implements NativePortableMediaSession.Observer {
        final byte[][] yuv;final byte[] pcm;final Map<Long,Integer>[] index;final Map<Long,Integer> expected=new HashMap<>();final Set<Long> seen=new HashSet<>();
        int[] byRendition={0,0};int frames,pcmCount,maxPixel;long yuvBytes,audioEnd;double squared,maxAudio,dot,aa,bb;
        @SuppressWarnings("unchecked") Oracle(byte[][] yuv,byte[] pcm,JSONArray[] times)throws Exception{this.yuv=yuv;this.pcm=pcm;index=new Map[]{new HashMap<Long,Integer>(),new HashMap<Long,Integer>()};for(int r=0;r<2;r++)for(int n=0;n<times[r].length();n++)index[r].put(Math.round(Double.parseDouble(times[r].getJSONObject(n).getString("best_effort_timestamp_time"))*1e6),n);}
        void expect(JSONObject plan,int rendition)throws Exception{JSONArray packets=plan.getJSONObject("video").getJSONArray("packets");for(int i=0;i<packets.length();i++)require(expected.put(packets.getJSONObject(i).getLong("timestamp"),rendition)==null,"duplicate expected video PTS");}
        public void video(long pts,byte[] data){Integer r=expected.get(pts);require(r!=null&&seen.add(pts),"unexpected/duplicate adaptive video timestamp "+pts);Integer n=index[r].get(pts);if(n==null)n=index[r].get(pts-1);if(n==null)n=index[r].get(pts+1);require(n!=null,"FFprobe frame timestamp "+pts);for(int j=0;j<data.length;j++)maxPixel=Math.max(maxPixel,Math.abs((data[j]&255)-(yuv[r][n*data.length+j]&255)));frames++;byRendition[r]++;yuvBytes+=data.length;}
        public void audio(long start,byte[] data){require(start==audioEnd,"AAC sample cursor reset or gap");ByteBuffer a=ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN),b=ByteBuffer.wrap(pcm).order(ByteOrder.LITTLE_ENDIAN);for(int j=0;j<data.length/2;j++){long n=start+j;require(n<pcm.length/2,"adaptive PCM overflow");double v=a.getShort()/32768.0,w=b.getShort((int)n*2)/32768.0,e=v-w;squared+=e*e;dot+=v*w;aa+=v*v;bb+=w*w;maxAudio=Math.max(maxAudio,Math.abs(e));pcmCount++;}audioEnd=start+data.length/2;}
        JSONObject report()throws Exception{double rms=Math.sqrt(squared/pcmCount),corr=dot/Math.sqrt(aa*bb);require(frames==90&&seen.size()==expected.size()&&maxPixel==0&&byRendition[0]>0&&byRendition[1]>0&&pcmCount==pcm.length/2&&rms<.002&&maxAudio<.03&&corr>.995,"adaptive independent oracle");return new JSONObject().put("frames",frames).put("lowFrames",byRendition[0]).put("highFrames",byRendition[1]).put("yuvBytes",yuvBytes).put("maxPixelDifference",maxPixel).put("pcmSamples",pcmCount).put("pcmRmsError",rms).put("pcmMaxError",maxAudio).put("pcmCorrelation",corr).put("audioCursor",audioEnd);}
    }
    private JSONArray manifests(NativeQuickJsRuntime rt,NativeIndexedMediaHttp http)throws Exception{
        String root=text(http,ORIGIN+"/media/"+("hls".equals(format)?"adaptive-master.m3u8":"adaptive.mpd"));
        JSONArray r=new JSONArray(eval(rt,"nativeAdaptiveRoot("+JSONObject.quote(format)+","+JSONObject.quote(root)+")"));
        if("hls".equals(format)){JSONArray list=new JSONArray();for(int i=0;i<r.length();i++){JSONObject m=r.getJSONObject(i);list.put(obj(rt,"nativeAdaptiveMedia("+JSONObject.quote(text(http,m.getString("playlist")))+","+JSONObject.quote(m.toString())+")"));}r=new JSONArray(eval(rt,"nativeAdaptiveAlign("+JSONObject.quote(list.toString())+")"));}
        require(r.length()==2,"actual two aligned manifest renditions");return r;
    }
    private static void rejectExpr(NativeQuickJsRuntime rt,String s)throws Exception{boolean refused=false;try{eval(rt,s);}catch(Exception e){refused=true;}require(refused,"incompatible manifest must refuse");}
    private static JSONObject plan(NativeQuickJsRuntime rt,JSONObject rendition,int i,byte[] init,byte[] bytes,JSONObject expected,JSONObject audioConfig)throws Exception{
        JSONObject actual=obj(rt,"nativeAdaptiveObserve("+JSONObject.quote(rendition.toString())+","+i+","+JSONObject.quote(hex(init))+","+JSONObject.quote(hex(bytes))+")");for(String k:new String[]{"videoStartUs","videoEndUs","audioStartTick","audioEndTick"})require(actual.getLong(k)==expected.getLong(k),"actual aligned random access boundary "+k);
        JSONObject p=packetPlan(rt,init,bytes);audioIdentity(p,expected,audioConfig);return p;
    }
    @Override public void onCreate(Bundle args){super.onCreate(args);format=args.getString("format","hls");start();}
    @Override public void onStart(){
        Bundle result=new Bundle();NativeIndexedMediaHttp http=null;
        try(NativeQuickJsRuntime rt=new NativeQuickJsRuntime()){
            http=new NativeIndexedMediaHttp(4187);rt.evaluate(new String(asset("demux.js"),StandardCharsets.UTF_8),"native-adaptive-demux.js",3000);
            JSONObject ledger=new JSONObject(new String(asset("identity.json"),StandardCharsets.UTF_8)),reps=ledger.getJSONObject("reps"),low=reps.getJSONObject("low"),high=reps.getJSONObject("high"),bad=reps.getJSONObject("bad");long duration=ledger.getLong("commonEndUs");
            JSONArray renditions=manifests(rt,http);JSONObject lowR=renditions.getJSONObject(0),highR=renditions.getJSONObject(1);
            require(lowR.getLong("bandwidth")<highR.getLong("bandwidth"),"actual manifest bandwidth order");
            JSONArray wrong=new JSONArray(renditions.toString());wrong.getJSONObject(1).put("codec","avc1.abcdef");rejectExpr(rt,"nativeAdaptiveAlign("+JSONObject.quote(wrong.toString())+")");
            wrong=new JSONArray(renditions.toString());JSONObject badSegment=wrong.getJSONObject(1).getJSONArray("segments").getJSONObject(1);badSegment.put("durationUs",badSegment.getLong("durationUs")+200000);rejectExpr(rt,"nativeAdaptiveAlign("+JSONObject.quote(wrong.toString())+")");
            byte[][] init={range(http,lowR.getString("init"),lowR.getJSONObject("initRange")),range(http,highR.getString("init"),highR.getJSONObject("initRange"))};
            JSONArray[] times={new JSONObject(new String(asset("low.json"),StandardCharsets.UTF_8)).getJSONArray("frames"),new JSONObject(new String(asset("high.json"),StandardCharsets.UTF_8)).getJSONArray("frames")};
            Oracle oracle=new Oracle(new byte[][]{asset("low.yuv"),asset("high.yuv")},asset("audio.pcm"),times);
            Intent intent=new Intent(Intent.ACTION_MAIN);intent.setClassName(getTargetContext(),"dev.aurora.browser.MainActivity");intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);activity=startActivitySync(intent);runOnMainSync(()->{screen=new Screen(activity);activity.setContentView(screen);});waitForIdleSync();
            NativePortableMediaSession player=null;JSONObject firstPlan=null,highOne=null;JSONArray decisions=new JSONArray();double throughput=0;int previous=-1,rollovers=0;Object audio=null,track=null,video=null;JSONObject playback;
            try{
                for(int i=0;i<6;i++){
                    if(player!=null)ready(player);
                    double threshold=highR.getLong("bandwidth")*1.25;int chosen=i==0?0:throughput>=threshold?1:0;JSONObject rendition=renditions.getJSONObject(chosen),segment=rendition.getJSONArray("segments").getJSONObject(i),expected=low.getJSONArray("fragments").getJSONObject(i);
                    double prior=throughput;long start=SystemClock.elapsedRealtimeNanos();NativeIndexedMediaHttp.Ticket t=http.begin(path(segment.getString("uri")),segment.getJSONObject("range"),MAX_BYTES/2);
                    long until=SystemClock.elapsedRealtime()+8000;while(!http.ready(t)&&SystemClock.elapsedRealtime()<until){if(player!=null)pump(player);SystemClock.sleep(10);}require(http.ready(t),"bounded actual network range");
                    byte[] b=http.finish(t);double elapsed=(SystemClock.elapsedRealtimeNanos()-start)/1e9;throughput=b.length*8/Math.max(.001,elapsed);
                    JSONObject p=plan(rt,rendition,i,init[chosen],b,expected,low);oracle.expect(p,chosen);
                    if(i==0){firstPlan=p;player=new NativePortableMediaSession(rt,p,0,duration,oracle,true);audio=ref(player,"audio");track=ref(player,"track");video=ref(player,"video");}
                    if(chosen==1&&i==1)highOne=p;
                    player.admit(p,i==5);
                    require(ref(player,"audio")==audio&&ref(player,"track")==track,"audio decoder and AudioTrack must remain identical");
                    Object nextVideo=ref(player,"video");if(previous>=0&&previous!=chosen){require(nextVideo!=video,"actual video codec replacement");rollovers++;}else require(nextVideo==video,"no unnecessary decoder reconfiguration");video=nextVideo;previous=chosen;
                    if(i==0){require(player.admissions==1,"native adaptive startup after first segment");player.play();}
                    pump(player);decisions.put(new JSONObject().put("segment",i).put("rendition",chosen==0?"low":"high").put("previousMeasuredBps",prior).put("thresholdBps",threshold).put("rangeBytes",b.length).put("transferMs",elapsed*1000).put("measuredBps",throughput).put("videoEpochs",player.videoEpochs).put("positionUs",player.positionUs()));
                }
                long end=SystemClock.elapsedRealtime()+10000;while(!player.ended()&&SystemClock.elapsedRealtime()<end){pump(player);SystemClock.sleep(10);}require(player.ended()&&player.positionUs()==duration,"exact final adaptive source clock");
                require(decisions.getJSONObject(0).getString("rendition").equals("low")&&decisions.getJSONObject(1).getString("rendition").equals("high")&&decisions.getJSONObject(2).getString("rendition").equals("low")&&rollovers==2&&player.videoRollovers==2&&player.videoEpochs==3&&player.retiredVideoEpochs==2,"actual measured low/high/low rollover sequence "+decisions);
                require(player.highFrames<=45&&player.highPcmTicks<=RATE*3&&player.waits>0&&player.resumes==player.waits&&heldWaitSamples>0&&screen.draws>0,"bounded real playback and waits");
                waitForIdleSync();result.putString("adaptiveScreenshot",screenshot());
                playback=new JSONObject().put("decisions",decisions).put("oracle",oracle.report()).put("videoEpochs",player.videoEpochs).put("videoRollovers",player.videoRollovers).put("retiredVideoEpochsBeforeClose",player.retiredVideoEpochs).put("audioAndTrackIdentityUnchanged",true).put("clockUs",player.positionUs()).put("waits",player.waits).put("resumes",player.resumes).put("heldWaitSamples",heldWaitSamples).put("peakFrames",player.highFrames).put("peakPcmTicks",player.highPcmTicks).put("canvasDraws",screen.draws);
            }finally{if(player!=null){player.close();require(player.released()&&player.retiredVideoEpochs==player.videoEpochs,"all actual codec epochs released");}}
            require(firstPlan!=null&&highOne!=null,"actual rollover plans retained only for negative checks");
            NativePortableMediaSession.Observer silent=new NativePortableMediaSession.Observer(){public void video(long pts,byte[] b){}public void audio(long at,byte[] b){}};
            try(NativePortableMediaSession fixed=new NativePortableMediaSession(rt,firstPlan,0,duration,silent)){fixed.admit(firstPlan,false);boolean refused=false;try{fixed.admit(highOne,false);}catch(AssertionError e){refused=e.toString().contains("configuration switch");}require(refused&&fixed.videoEpochs==1,"default fixed session still rejects real AVC change");}
            JSONObject high2=highR.getJSONArray("segments").getJSONObject(2);JSONObject p2=plan(rt,highR,2,init[1],range(http,high2.getString("uri"),high2.getJSONObject("range")),low.getJSONArray("fragments").getJSONObject(2),low);
            try(NativePortableMediaSession misaligned=new NativePortableMediaSession(rt,firstPlan,0,duration,silent,true)){misaligned.admit(firstPlan,false);boolean refused=false;try{misaligned.admit(p2,false);}catch(AssertionError e){refused=e.toString().contains("discontinuous fragment");}require(refused&&misaligned.videoEpochs==1,"actual misaligned segment cannot roll decoder");}
            JSONObject badRange=bad.getJSONArray("fragments").getJSONObject(1);byte[] badInit=http.get("/media/adaptive-bad.mp4",bad.getJSONObject("initRange"),MAX_BYTES/2),badBytes=http.get("/media/adaptive-bad.mp4",badRange,MAX_BYTES/2);JSONObject badPlan=packetPlan(rt,badInit,badBytes);boolean audioRefused=false;try{audioIdentity(badPlan,low.getJSONArray("fragments").getJSONObject(1),low);}catch(AssertionError e){audioRefused=e.toString().contains("same-audio packet identity");}require(audioRefused,"actual incompatible AAC identity refused before admission");
            NativeIndexedMediaHttp.Ticket canceled=http.begin("/media/adaptive-cancel",null,64);require(canceled.firstByte.await(3,TimeUnit.SECONDS),"actual adaptive cancellation socket partial");http.cancelGeneration();boolean refused=false;try{http.finish(canceled);}catch(java.util.concurrent.CancellationException e){refused=true;}require(refused,"stale adaptive read rejected");
            http.close();require(http.awaitTermination(),"adaptive transport executor terminated");
            playback.put("format",format).put("manifestMisalignmentRefused",true).put("manifestCodecMismatchRefused",true).put("defaultAVCChangeRefused",true).put("actualMisalignedFragmentRefused",true).put("actualDifferentAudioRefused",true).put("partialCanceled",true).put("resourcesReleased",true).put("transportTerminated",true);
            result.putString("adaptive",playback.toString());Log.i(TAG,"AURORA_ADAPTIVE_NATIVE_OK "+playback);finish(Activity.RESULT_OK,result);
        }catch(Throwable e){Log.e(TAG,"adaptive qualification failed",e);result.putString("failure",e.toString());finish(Activity.RESULT_CANCELED,result);}
        finally{if(http!=null)http.close();if(activity!=null)runOnMainSync(()->{if(screen!=null)screen.replace(null);activity.finish();});}
    }
}
