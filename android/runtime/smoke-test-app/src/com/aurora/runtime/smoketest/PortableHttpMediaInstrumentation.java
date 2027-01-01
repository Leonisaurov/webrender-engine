package com.aurora.runtime.smoketest;

import static com.aurora.runtime.smoketest.NativePortableMediaAdapter.*;
import android.app.Activity;
import android.app.Instrumentation;
import android.graphics.Bitmap;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.Log;
import com.aurora.runtime.NativeQuickJsRuntime;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.CancellationException;
import java.util.concurrent.TimeUnit;

public final class PortableHttpMediaInstrumentation extends Instrumentation {
    private static final String TAG="AuroraHttpMedia";
    private static final int PORT=4187;
    private byte[] asset(String file)throws Exception{
        try(InputStream in=getContext().getAssets().open("native-media/"+file);ByteArrayOutputStream out=new ByteArrayOutputStream()){
            byte[] b=new byte[8192];for(int n;(n=in.read(b))!=-1;){out.write(b,0,n);require(out.size()<=16*1024*1024,"oracle fixture bound");}return out.toByteArray();
        }
    }
    private static JSONObject eval(NativeQuickJsRuntime rt,String s)throws Exception{return new JSONObject(rt.evaluate(s,"native-http-media.js",3000));}
    private static final class Indexed {
        final NativeQuickJsRuntime rt;final NativeIndexedMediaHttp transport;final JSONObject index;final JSONArray segments;final String raw;
        final long endTick,durationUs;final byte[] init;
        final Map<Integer,String> verifiedHashes=new HashMap<>();
        Indexed(NativeQuickJsRuntime rt,NativeIndexedMediaHttp transport)throws Exception{
            this.rt=rt;this.transport=transport;
            raw=new String(transport.get("/media/index.json",null,256*1024),StandardCharsets.UTF_8);
            JSONObject parsed=eval(rt,"nativeIndexValidate("+JSONObject.quote(raw)+")");index=parsed.getJSONObject("index");segments=index.getJSONArray("segments");endTick=parsed.getLong("endTick");JSONObject last=segments.getJSONObject(segments.length()-1);durationUs=Math.min(last.getLong("videoEndUs"),NativePortableMediaSession.us(last.getLong("audioEndTick")));
            require(index.getInt("sampleRate")==RATE&&segments.length()==6,"exact native index shape");
            JSONObject s=segments.getJSONObject(0);init=transport.get(s.getString("init"),s.getJSONObject("initRange"),MAX_BYTES/2);
        }
        NativeIndexedMediaHttp.Ticket start(int i)throws Exception{
            JSONObject s=segments.getJSONObject(i);return transport.begin(s.getString("uri"),s.getJSONObject("range"),MAX_BYTES/2);
        }
        JSONObject plan(int i,NativeIndexedMediaHttp.Ticket ticket)throws Exception{
            byte[] b=transport.finish(ticket);String sha=hex(MessageDigest.getInstance("SHA-256").digest(b));
            String prev=verifiedHashes.get(i);require(prev==null||prev.equals(sha),"changed immutable segment bytes");
            rt.evaluate("nativeMediaInit("+JSONObject.quote(hex(init))+")","http-init.js",3000);
            JSONObject admission=eval(rt,"nativeMediaAppend("+JSONObject.quote(hex(b))+")");require(admission.getInt("added")>0&&admission.getInt("discarded")==0,"actual HTTP fragment demux");
            JSONObject p=eval(rt,"nativeMediaPlan()"),s=segments.getJSONObject(i);
            JSONArray v=p.getJSONObject("video").getJSONArray("packets"),a=p.getJSONObject("audio").getJSONArray("packets");
            JSONObject firstV=v.getJSONObject(0),lastV=v.getJSONObject(v.length()-1),firstA=a.getJSONObject(0),lastA=a.getJSONObject(a.length()-1);
            require(firstV.getBoolean("key")&&firstV.getLong("timestamp")==s.getLong("videoStartUs")&&lastV.getLong("timestamp")+lastV.getLong("duration")==s.getLong("videoEndUs"),"HTTP actual video/index mismatch");
            require(Math.round(firstA.getLong("timestamp")*RATE/1e6)==s.getLong("audioStartTick")&&Math.round((lastA.getLong("timestamp")+lastA.getLong("duration"))*RATE/1e6)==s.getLong("audioEndTick"),"HTTP actual audio/index mismatch");
            verifiedHashes.put(i,sha);return p;
        }
        JSONObject get(int i)throws Exception{return plan(i,start(i));}
        JSONObject locate(long us)throws Exception{return eval(rt,"nativeIndexSeek("+JSONObject.quote(raw)+","+us+")");}
    }
    private static void pump(NativePortableMediaSession p)throws Exception{p.pump();Bitmap b=p.frame();if(b!=null)b.recycle();}
    private static void progress(NativePortableMediaSession p,long target)throws Exception{
        long until=SystemClock.elapsedRealtime()+6000;while(p.positionUs()<target&&SystemClock.elapsedRealtime()<until){pump(p);SystemClock.sleep(10);}require(p.positionUs()>=target,"HTTP native playback did not progress "+p.debug());
    }
    private static void ready(NativePortableMediaSession p)throws Exception{
        long until=SystemClock.elapsedRealtime()+6000;while(!p.canAdmit()&&SystemClock.elapsedRealtime()<until){pump(p);SystemClock.sleep(10);}require(p.canAdmit(),"HTTP backpressure window");
    }
    private static JSONObject status(NativePortableMediaSession p)throws Exception{return new JSONObject().put("admissions",p.admissions).put("peakFrames",p.highFrames).put("peakPcmTicks",p.highPcmTicks).put("evictedFrames",p.evictedFrames).put("waits",p.waits).put("resumes",p.resumes).put("clockUs",p.positionUs());}
    private static JSONObject sparse(Indexed index,long targetUs,byte[] yuv,byte[] pcm,JSONArray times)throws Exception{
        JSONObject position=index.locate(targetUs);int first=position.getInt("first"),last=position.getInt("last");long tick=position.getLong("targetTick");
        PortableRollingMediaInstrumentation.Oracle oracle=new PortableRollingMediaInstrumentation.Oracle(yuv,pcm,times,tick);
        JSONObject preroll=index.get(first),evidence;
        try(NativePortableMediaSession p=new NativePortableMediaSession(index.rt,preroll,tick,index.durationUs,oracle)){
            p.admit(preroll,first==index.segments.length()-1);for(int i=first+1;i<=last;i++)p.admit(index.get(i),i==index.segments.length()-1);
            require(p.positionUs()==position.getLong("clockUs"),"HTTP exact seek target");p.play();progress(p,targetUs+180000);
            require(p.displayedUs()>=targetUs-70000&&p.displayedUs()<=p.positionUs(),"HTTP seek frame selection");
            evidence=status(p).put("first",first).put("last",last).put("targetUs",targetUs).put("oracle",oracle.report());p.close();require(p.released(),"HTTP seek resources released");
        }return evidence;
    }
    private static void reject(NativeIndexedMediaHttp t,String path,JSONObject range,String reason)throws Exception{
        boolean rejected=false;try{t.get(path,range,64);}catch(Exception e){rejected=e.toString().contains(reason);}require(rejected,"HTTP refusal "+path+" expected "+reason);
    }
    @Override public void onCreate(Bundle args){super.onCreate(args);start();}
    @Override public void onStart(){
        Bundle result=new Bundle();
        try(NativeQuickJsRuntime rt=new NativeQuickJsRuntime();NativeIndexedMediaHttp http=new NativeIndexedMediaHttp(PORT)){
            rt.evaluate(new String(asset("demux.js"),StandardCharsets.UTF_8),"http-demux.js",3000);Indexed index=new Indexed(rt,http);
            byte[] yuv=asset("rolling-reference.yuv"),pcm=asset("rolling-reference.pcm");JSONArray times=new JSONObject(new String(asset("rolling-reference.json"),StandardCharsets.UTF_8)).getJSONArray("frames");
            PortableRollingMediaInstrumentation.Oracle oracle=new PortableRollingMediaInstrumentation.Oracle(yuv,pcm,times,0);JSONObject first=index.get(0),forward;
            try(NativePortableMediaSession p=new NativePortableMediaSession(rt,first,0,index.durationUs,oracle)){
                p.admit(first,false);p.play();progress(p,250000);require(http.completed==3&&p.admissions==1,"startup before remaining network transfers");
                for(int i=1;i<index.segments.length();i++){
                    ready(p);NativeIndexedMediaHttp.Ticket ticket=index.start(i);long until=SystemClock.elapsedRealtime()+8000,held=-1;
                    while(!http.ready(ticket)&&SystemClock.elapsedRealtime()<until){pump(p);if(p.waiting()){if(held<0)held=p.positionUs();else require(p.positionUs()==held,"HTTP underrun moved clock");}SystemClock.sleep(10);}
                    require(http.ready(ticket),"HTTP segment deadline");p.admit(index.plan(i,ticket),i==index.segments.length()-1);
                }
                long until=SystemClock.elapsedRealtime()+8000;while(!p.ended()&&SystemClock.elapsedRealtime()<until){pump(p);SystemClock.sleep(10);}
                require(p.ended()&&Math.abs(p.positionUs()-NativePortableMediaSession.us(index.endTick))<=1&&p.waits==2&&p.resumes==2&&oracle.frames==times.length()&&oracle.comparedPcm==pcm.length/2,"HTTP exact EOS/clock/rebuffer");
                forward=status(p).put("oracle",oracle.report());p.close();require(p.released(),"forward resources released");
            }
            http.cancelGeneration();JSONObject initial=index.get(0);boolean stale=false;long cancelMs;
            PortableRollingMediaInstrumentation.Oracle early=new PortableRollingMediaInstrumentation.Oracle(yuv,pcm,times,0);
            try(NativePortableMediaSession p=new NativePortableMediaSession(rt,initial,0,index.durationUs,early)){
                p.admit(initial,false);p.play();progress(p,250000);
                NativeIndexedMediaHttp.Ticket pending=index.start(1);require(pending.firstByte.await(5,TimeUnit.SECONDS),"actual HTTP partial body received");
                long start=SystemClock.elapsedRealtime();http.cancelGeneration();cancelMs=SystemClock.elapsedRealtime()-start;
                try{http.finish(pending);}catch(CancellationException e){stale=true;}require(stale&&http.canceled==1,"stale partial-body completion rejected");
                p.close();require(p.released(),"canceled navigation releases media generation");
            }
            JSONObject forwardSeek=sparse(index,4400000,yuv,pcm,times);http.cancelGeneration();JSONObject backward=sparse(index,2400000,yuv,pcm,times);
            JSONObject range=new JSONObject().put("start",2).put("end",5);
            reject(http,"/media/refuse-redirect",range,"unexpected HTTP status 302");
            reject(http,"/media/refuse-ignored",range,"unexpected HTTP status 200");
            reject(http,"/media/refuse-range",range,"invalid Content-Range");
            reject(http,"/media/refuse-length",range,"length mismatch");
            reject(http,"/media/refuse-encoding",range,"encoded media");
            reject(http,"http://192.0.2.1/media/program.mp4",range,"unadmitted media URI");
            JSONObject evidence=new JSONObject().put("forward",forward).put("forwardSeek",forwardSeek).put("backwardSeek",backward).put("partialCancellationRejected",stale).put("cancelMs",cancelMs).put("completedRequests",http.completed).put("canceledRequests",http.canceled).put("verifiedSegmentHashes",index.verifiedHashes.size()).put("durationUs",index.durationUs).put("refusals",6);
            Log.i(TAG,"AURORA_NATIVE_HTTP_MEDIA_OK "+evidence);result.putString("httpMedia",evidence.toString());finish(Activity.RESULT_OK,result);
        }catch(Throwable e){Log.e(TAG,"native HTTP media failure",e);result.putString("failure",e.toString());finish(Activity.RESULT_CANCELED,result);}
    }
}
