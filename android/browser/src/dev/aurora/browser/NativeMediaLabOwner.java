package dev.aurora.browser;

import static dev.aurora.browser.NativePortableMediaAdapter.*;
import android.content.Context;
import android.graphics.Bitmap;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import com.aurora.runtime.NativeQuickJsRuntime;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** Experimental bundled media owner. No guest RPC or arbitrary document registration.
 * Runtime methods run on that loader's existing single owner. All frame leases
 * are UI-owned and bounded; Asset-read cancellation is signaled immediately when the
 * PageLoader generation changes. */
public final class NativeMediaLabOwner {
    private static final boolean WORKER=true;
    private volatile java.util.concurrent.ThreadPoolExecutor worker;
    private volatile Thread mediaThread;
    private volatile boolean workerBusy,workerStopping;
    private volatile Batch completed;
    private volatile int batches,queuePeak,replyPeak,workerStarts,workerStops;
    private volatile long workerMaxMs;private volatile boolean assetReaderTerminated=true;
    private volatile int supersededSnapshots;
    private volatile String manifestFormat="indexed";private volatile int manifestReads,preflightFragments,preflightBytes,firstPlaybackReads,knownAtFirstPlay,knownSegments,transportRedirects,transportCompleted,waits,resumes;private volatile boolean exactEnd;private volatile String adaptiveDecisions="[]";private volatile int videoRollovers,videoEpochs;
    /** Package-private instrumentation observer seam. Production never installs
     * it; no guest RPC or raw output archive. One observer per decoder epoch. */
    interface QualificationObserver { NativePortableMediaSession.Observer session(long targetTick)throws Exception; }
    private volatile QualificationObserver qualificationObserver;
    void setQualificationObserver(QualificationObserver observer){if(player!=null||workerBusy)throw new IllegalStateException("media session already started");qualificationObserver=observer;}
    private static final class Batch {final long generation;final java.util.ArrayList<JSONObject> replies=new java.util.ArrayList<>();Throwable failure;boolean dispose;Batch(long g){generation=g;}void add(JSONObject s){if(replies.size()>=17)throw new IllegalStateException("worker reply budget");replies.add(s);}}
    public static final String PAGE="https://aurora.local/media-lab.html";
    private final Context context;private final AuroraSurfaceView view;private final Runnable tickRequest;
    private final Handler main=new Handler(Looper.getMainLooper());
    private volatile long active=-1;
    private volatile NativeMediaLabTransport http;
    private volatile NativeMediaLabFrameRegistry registry;
    private NativeQuickJsRuntime demux;
    private NativeMediaLabIndex index;private NativePortableMediaSession player;private NativeMediaLabTransport.Ticket ticket;
    private long doc,seek=1;private int next;private boolean wanted,lastWaiting;
    private String frameHandle;private volatile long framePts,frameAgeUs,maxFrameAgeUs;
    private volatile long positionUs;
    private volatile int framesPublished,registryPeak,nativeResolved,nativeRejected,held,decoderGenerations,canceled,peakFrames,peakPcm;
    private volatile boolean released=true,staleRejected,guestPrivate,gestureCommand,everActivated,partialPending,activatedReady;
    private volatile int frameColor,decodedVideoFrames;
    private volatile long decodedAudioSamples;
    private volatile String error="",domEvents="[]",state="idle",closedReason="",frameId="";
    NativeMediaLabOwner(Context context,AuroraSurfaceView view,Runnable tickRequest){this.context=context;this.view=view;this.tickRequest=tickRequest;}
    private String asset(String name)throws Exception{try(InputStream in=context.getAssets().open("fixtures/media-lab/"+name);ByteArrayOutputStream out=new ByteArrayOutputStream()){byte[] b=new byte[8192];for(int n;(n=in.read(b))!=-1;){out.write(b,0,n);require(out.size()<=4*1024*1024,"diagnostic asset cap");}return new String(out.toByteArray(),StandardCharsets.UTF_8);}}
    static boolean available(Context c){for(String name:new String[]{"page.html","index.json","program.mp4","demux.js","page-hls.html","page-dash.html","master.m3u8","media.m3u8","manifest.mpd"}){try(InputStream in=c.getAssets().open("fixtures/media-lab/"+name)){if(in.read()<0)return false;}catch(java.io.IOException e){return false;}}return true;}
    static boolean httpAvailable(Context c){if(!available(c))return false;for(String n:new String[]{"http-enabled","page-http-hls.html","page-http-dash.html"}){try(InputStream in=c.getAssets().open("fixtures/media-lab/"+n)){if(in.read()<0)return false;}catch(java.io.IOException e){return false;}}return true;}
    static boolean adaptiveAvailable(Context c){if(!httpAvailable(c))return false;for(String n:new String[]{"adaptive-identity.json","page-http-adaptive-hls.html","page-http-adaptive-dash.html"}){try(InputStream in=c.getAssets().open("fixtures/media-lab/"+n)){if(in.read()<0)return false;}catch(java.io.IOException e){return false;}}return true;}
    static boolean adaptiveFormat(String f){return f.equals("http-adaptive-hls")||f.equals("http-adaptive-dash");}
    static boolean admittedFormat(Context c,String f){return java.util.Arrays.asList("indexed","hls","dash").contains(f)||java.util.Arrays.asList("http-hls","http-dash").contains(f)&&httpAvailable(c)||adaptiveFormat(f)&&adaptiveAvailable(c);}
    static String expectedSource(String f){return "https://aurora.local/media-lab/"+("http-adaptive-hls".equals(f)?"adaptive-master.m3u8":"http-adaptive-dash".equals(f)?"adaptive.mpd":"http-hls".equals(f)?"http-master.m3u8":"http-dash".equals(f)?"http-manifest.mpd":"hls".equals(f)?"master.m3u8":"dash".equals(f)?"manifest.mpd":"index.json");}
    boolean owns(long generation){return active==generation;}
    private void alive(long generation){if(!owns(generation))throw new java.util.concurrent.CancellationException("stale PageLoader media generation");}
    void invalidate(String why){
        active=-1;activatedReady=false;partialPending=false;closedReason=why;NativeMediaLabTransport h=http;if(h!=null){h.close();canceled=h.canceled;}
        main.removeCallbacks(tickRequest);NativeMediaLabFrameRegistry r=registry;registry=null;
        if(r!=null){Runnable close=()->{if(active==-1&&registry==null){nativeResolved=Math.max(nativeResolved,r.resolved());nativeRejected=Math.max(nativeRejected,r.rejected());registryPeak=Math.max(registryPeak,r.peak());held=0;}r.close();if(registry==null)view.setNativeMediaLabRegistry(null);};if(Looper.myLooper()==Looper.getMainLooper())close.run();else main.post(close);}
    }
    void cleanup(){
        java.util.concurrent.ThreadPoolExecutor w=worker;
        if(w==null){cleanupMedia();return;}
        if(workerStopping)return;
        workerStopping=true;completed=null;
        w.execute(()->{try{cleanupMedia();}catch(Throwable e){error=e.toString();}finally{workerBusy=false;completed=null;workerStops++;}});
        queuePeak=Math.max(queuePeak,w.getQueue().size());w.shutdown();
    }
    private void cleanupMedia(){
        if(player!=null){player.close();require(player.released(),"PageLoader native decoder/audio cleanup");player=null;}
        if(http!=null){canceled=Math.max(canceled,http.canceled);http.close();try{require(http.awaitTermination(),"asset reader termination");}catch(InterruptedException e){Thread.currentThread().interrupt();throw new IllegalStateException(e);}http=null;assetReaderTerminated=true;}
        if(demux!=null){demux.close();demux=null;}index=null;ticket=null;wanted=false;frameHandle=null;released=true;state="disposed";
    }
    private interface UiWork {Object run()throws Exception;}
    private Object ui(long generation,UiWork work)throws Exception{
        CountDownLatch done=new CountDownLatch(1);AtomicReference<Object> value=new AtomicReference<>();AtomicReference<Throwable> failure=new AtomicReference<>();
        main.post(()->{try{alive(generation);value.set(work.run());}catch(Throwable t){failure.set(t);}finally{done.countDown();}});
        if(!done.await(1200,TimeUnit.MILLISECONDS)){invalidate("UI lease deadline");throw new IllegalStateException("bounded UI media lease deadline");}
        if(failure.get() instanceof Exception)throw (Exception)failure.get();if(failure.get()!=null)throw new IllegalStateException(failure.get());alive(generation);return value.get();
    }
    private static String evaluate(NativeQuickJsRuntime r,String source)throws Exception{return r.evaluateAwaitingPromise(source,"page-loader-media-probe.js",3000);}
    void activate(NativeQuickJsRuntime render,long generation,String url,String format)throws Exception{
        if(!PAGE.equals(url))return;require(admittedFormat(context,format),"admitted fixed lab format");manifestFormat=format;manifestReads=0;preflightFragments=0;preflightBytes=0;firstPlaybackReads=0;knownAtFirstPlay=0;knownSegments=0;transportRedirects=0;transportCompleted=0;waits=0;resumes=0;exactEnd=false;adaptiveDecisions="[]";videoRollovers=0;videoEpochs=0;
        if(worker!=null){require(worker.isTerminated(),"prior document worker is still retiring");worker=null;}
        workerStopping=false;workerBusy=false;completed=null;
        if(WORKER){worker=new java.util.concurrent.ThreadPoolExecutor(1,1,0,TimeUnit.MILLISECONDS,new java.util.concurrent.ArrayBlockingQueue<>(1),r->{Thread t=new Thread(r,"AuroraMediaDocumentWorker");mediaThread=t;workerStarts++;return t;});}
        active=generation;everActivated=true;activatedReady=false;released=false;seek=1;state="idle";closedReason="";error="";
        positionUs=0;frameHandle=null;frameId="";framePts=0;frameColor=0;frameAgeUs=0;maxFrameAgeUs=0;partialPending=false;gestureCommand=false;
        // All frame/decoder/buffer/event metrics belong to this document.
        // Only workerStarts/workerStops are lifetime counters for leak checks.
        framesPublished=0;nativeResolved=0;nativeRejected=0;registryPeak=0;held=0;decoderGenerations=0;canceled=0;peakFrames=0;peakPcm=0;decodedVideoFrames=0;decodedAudioSamples=0;batches=0;queuePeak=0;replyPeak=0;workerMaxMs=0;supersededSnapshots=0;domEvents="[]";staleRejected=false;assetReaderTerminated=true;
        JSONObject info=new JSONObject(evaluate(render,"__auroraNativeMediaLabEnsure()"));require(info.getString("tag").equals("video")&&info.getInt("sessions")==1,"normal PageLoader actual video");
        doc=new JSONObject(evaluate(render,"__auroraNativeMediaLab.state()")).getLong("document");
        String console=evaluate(render,"JSON.stringify(AuroraAndroid.getPageConsole())");
        guestPrivate=console.contains("PRIVATE_MEDIA_GUEST undefined undefined undefined");
        require(guestPrivate,"guest must not observe private media bridge: "+console);
        ui(generation,()->{NativeMediaLabFrameRegistry r=new NativeMediaLabFrameRegistry(view);r.epoch(doc,seek);registry=r;view.setNativeMediaLabRegistry(r);return null;});
        JSONArray retired=new JSONArray(evaluate(render,"__auroraNativeMediaLab.pull()"));for(int i=0;i<retired.length();i++)require("dispose".equals(retired.getJSONObject(i).getString("op")),"unexpected stale command before activation");
        activatedReady=true;schedule(generation);
    }
    void schedule(long generation){if(owns(generation))main.postDelayed(tickRequest,40);}
    private void open(long generation,long target)throws Exception{
        alive(generation);JSONObject pos=index.locate(target);int first=pos.getInt("first"),last=pos.getInt("last");long tick=pos.getLong("targetTick");JSONObject p=index.get(first);alive(generation);
        QualificationObserver q=qualificationObserver;NativePortableMediaSession.Observer observer=q==null?null:q.session(tick);
        player=new NativePortableMediaSession(demux,p,tick,index.durationUs,new NativePortableMediaSession.Observer(){
            public void video(long pts,byte[] yuv)throws Exception{require(yuv.length==160*96*3/2,"actual decoder YUV shape");decodedVideoFrames++;if(observer!=null)observer.video(pts,yuv);}
            public void audio(long start,byte[] pcm)throws Exception{require(pcm.length>0&&pcm.length%2==0,"actual decoded PCM shape");decodedAudioSamples+=pcm.length/2;if(observer!=null)observer.audio(start,pcm);}
        },index.adaptive());decoderGenerations++;
        player.admit(p,first==index.segments.length()-1);for(int i=first+1;i<=last;i++){alive(generation);player.admit(index.get(i),i==index.segments.length()-1);}
        index.verifySeek(first,last,tick);next=last+1;lastWaiting=false;frameHandle=null;positionUs=player.positionUs();
    }
    private JSONObject snapshot(long generation,long id,String... events)throws Exception{
        alive(generation);positionUs=player.positionUs();knownSegments=index.known.size();adaptiveDecisions=index.adaptiveDecisions().toString();videoRollovers=player.videoRollovers;videoEpochs=player.videoEpochs;exactEnd=index.exactEnd;transportRedirects=http.redirects;transportCompleted=http.completed;waits=Math.max(waits,player.waits);resumes=Math.max(resumes,player.resumes);peakFrames=Math.max(peakFrames,player.highFrames);peakPcm=Math.max(peakPcm,player.highPcmTicks);
        JSONObject s=new JSONObject().put("document",doc).put("seek",seek).put("position",positionUs/1e6).put("duration",index.durationUs/1e6).put("paused",!wanted).put("ended",player.ended()).put("ready",true);
        if(id>0)s.put("id",id);if(events.length>0)s.put("events",new JSONArray(java.util.Arrays.asList(events)));
        Bitmap f=player.frame();if(f!=null){try{framePts=player.displayedUs();frameAgeUs=Math.max(0,positionUs-framePts);maxFrameAgeUs=Math.max(maxFrameAgeUs,frameAgeUs);frameColor=f.getPixel(30,30);frameHandle=(String)ui(generation,()->{NativeMediaLabFrameRegistry r=registry;require(r!=null,"document frame registry");String h=r.publish(f,doc,seek);registryPeak=Math.max(registryPeak,r.peak());nativeResolved=Math.max(nativeResolved,r.resolved());nativeRejected=Math.max(nativeRejected,r.rejected());held=r.held();return h;});framesPublished++;frameId=frameHandle;}finally{f.recycle();}}
        if(frameHandle!=null)s.put("frame",new JSONObject().put("handle",frameHandle).put("document",doc).put("seek",seek).put("width",160).put("height",96).put("ptsUs",framePts));
        return s;
    }
    private void apply(NativeQuickJsRuntime r,long generation,JSONObject s)throws Exception{
        alive(generation);
        if(WORKER){
            String result=evaluate(r,"__auroraNativeMediaLab.applyWorker("+JSONObject.quote(s.toString())+")");
            if("superseded".equals(result)){supersededSnapshots++;return;}
            require("applied".equals(result),"foreign worker snapshot rejected: "+result);
        }else require("true".equals(evaluate(r,"__auroraNativeMediaLab.apply("+JSONObject.quote(s.toString())+")")),"PageLoader snapshot rejected");
        domEvents=evaluate(r,"__auroraNativeMediaLabDomEvents()");
    }
    String tick(NativeQuickJsRuntime render,long generation)throws Exception{
        alive(generation);
        if(!WORKER){
            Batch b=process(render,generation,new JSONArray(evaluate(render,"__auroraNativeMediaLab.pull()")));
            if(b.dispose){invalidate("DOM dispose");cleanup();return null;}
            return b.replies.isEmpty()?null:evaluate(render,"__auroraNativeMediaLabPaint()");
        }
        Batch done=completed;boolean changed=false;
        if(done!=null){
            completed=null;workerBusy=false;
            require(done.generation==generation,"foreign worker reply");
            if(done.failure!=null){if(done.failure instanceof Exception)throw (Exception)done.failure;throw new IllegalStateException(done.failure);}
            if(done.dispose){invalidate("DOM dispose");cleanup();return null;}
            for(JSONObject s:done.replies){apply(render,generation,s);changed=true;}
        }
        if(!workerBusy&&!workerStopping){
            JSONArray commands=new JSONArray(evaluate(render,"__auroraNativeMediaLab.pull()"));
            require(commands.length()<=16,"worker command budget");
            if(commands.length()>0||player!=null){
                workerBusy=true;java.util.concurrent.ThreadPoolExecutor w=worker;
                w.execute(()->{long start=SystemClock.elapsedRealtime();Batch b;
                    try{b=process(null,generation,commands);}catch(Throwable e){b=new Batch(generation);b.failure=e;}
                    workerMaxMs=Math.max(workerMaxMs,SystemClock.elapsedRealtime()-start);batches++;replyPeak=Math.max(replyPeak,b.replies.size());
                    if(owns(generation)&&!workerStopping)completed=b;
                });queuePeak=Math.max(queuePeak,w.getQueue().size());
            }
        }
        return changed?evaluate(render,"__auroraNativeMediaLabPaint()"):null;
    }
    private void emit(NativeQuickJsRuntime render,long generation,Batch b,JSONObject s)throws Exception{if(render!=null)apply(render,generation,s);b.add(s);}

    private Batch process(NativeQuickJsRuntime render,long generation,JSONArray commands)throws Exception{
        require(!WORKER||Thread.currentThread()==mediaThread,"codec owner thread");
        alive(generation);Batch batch=new Batch(generation);require(commands.length()<=16,"bounded command batch");
        for(int i=0;i<commands.length();i++){
            alive(generation);JSONObject c=commands.getJSONObject(i);long id=c.getLong("id");String op=c.getString("op");
            require(c.getLong("document")==doc,"foreign PageLoader media command");
            if(op.equals("load")){
                require(index==null&&c.getLong("seek")==seek&&expectedSource(manifestFormat).equals(c.getString("url")),"controlled PageLoader load");
                gestureCommand=true;state="opening";http=manifestFormat.startsWith("http-")?new NativeMediaLabHttpTransport(false,adaptiveFormat(manifestFormat)):new NativeMediaLabAssetTransport(context);assetReaderTerminated=false;alive(generation);demux=new NativeQuickJsRuntime();demux.evaluate(asset("demux.js"),"document-media-demux.js",3000);index=new NativeMediaLabIndex(demux,http,manifestFormat,adaptiveFormat(manifestFormat)?asset("adaptive-identity.json"):null);manifestReads=index.manifestReads;preflightFragments=index.preflightFragments;preflightBytes=index.preflightBytes;open(generation,0);emit(render,generation,batch,snapshot(generation,id,"loadedmetadata","canplay"));state="ready";
            }else if(op.equals("play")){require(c.getLong("seek")==seek&&player!=null,"play owner");if(firstPlaybackReads==0){firstPlaybackReads=http.completed;knownAtFirstPlay=index.known.size();}wanted=true;player.play();state="playing";emit(render,generation,batch,snapshot(generation,id,"play","playing"));}
            else if(op.equals("pause")){require(c.getLong("seek")==seek&&player!=null,"pause owner");wanted=false;player.pause();state="paused";emit(render,generation,batch,snapshot(generation,id,"pause"));}
            else if(op.equals("seek")){
                require(c.getLong("seek")==seek+1,"PageLoader seek epoch");state="seeking";http.cancelGeneration();canceled=http.canceled;ticket=null;player.close();require(player.released(),"seek old owner release");player=null;seek++;
                ui(generation,()->{registry.epoch(doc,seek);held=0;return null;});open(generation,c.getLong("target"));if(wanted)player.play();state=wanted?"playing":"paused";emit(render,generation,batch,snapshot(generation,id,wanted?new String[]{"seeked","playing"}:new String[]{"seeked"}));
            }else if(op.equals("dispose")){batch.dispose=true;return batch;}else throw new AssertionError("unexpected media operation");
        }
        if(player!=null){
            alive(generation);player.pump();
            partialPending=ticket!=null&&ticket.firstByte.getCount()==0&&!http.ready(ticket);
            if(ticket!=null&&http.ready(ticket)){NativeMediaLabTransport.Ticket t=ticket;ticket=null;player.admit(index.plan(next,t),next==index.segments.length()-1);next++;}
            if(wanted&&ticket==null&&next<index.segments.length()&&player.canAdmit())ticket=index.start(next);
            boolean w=player.waiting();if(w!=lastWaiting)state=w?"waiting":wanted?"playing":"paused";String[] ev=w!=lastWaiting?new String[]{w?"waiting":"playing"}:new String[0];lastWaiting=w;
            if(player.ended()&&!state.equals("ended")){state="ended";wanted=false;ev=new String[]{"ended"};}
            emit(render,generation,batch,snapshot(generation,0,ev));
        }
        alive(generation);return batch;
    }
    void failed(Throwable t){if(t instanceof java.util.concurrent.CancellationException){staleRejected=true;return;}error=t.toString();invalidate("media failure");cleanup();}
    public JSONObject diagnostics()throws Exception{
        NativeMediaLabFrameRegistry r=registry;if(r!=null&&Looper.myLooper()==Looper.getMainLooper()){nativeResolved=Math.max(nativeResolved,r.resolved());nativeRejected=Math.max(nativeRejected,r.rejected());registryPeak=Math.max(registryPeak,r.peak());held=r.held();}
        return new JSONObject().put("adaptiveDecisions",new JSONArray(adaptiveDecisions)).put("videoRollovers",videoRollovers).put("videoEpochs",videoEpochs).put("manifestFormat",manifestFormat).put("manifestReads",manifestReads).put("preflightFragments",preflightFragments).put("preflightBytes",preflightBytes).put("firstPlaybackReads",firstPlaybackReads).put("knownAtFirstPlay",knownAtFirstPlay).put("knownSegments",knownSegments).put("exactEnd",exactEnd).put("transportRedirects",transportRedirects).put("transportCompleted",transportCompleted).put("waits",waits).put("resumes",resumes).put("workerMode",WORKER).put("workerAlive",mediaThread!=null&&mediaThread.isAlive()).put("workerBusy",workerBusy).put("workerStarts",workerStarts).put("workerStops",workerStops).put("workerBatches",batches).put("workerQueuePeak",queuePeak).put("workerReplyPeak",replyPeak).put("workerMaxMs",workerMaxMs).put("assetReaderTerminated",assetReaderTerminated).put("supersededSnapshots",supersededSnapshots).put("active",active).put("positionUs",positionUs).put("state",state).put("error",error).put("released",released).put("everActivated",everActivated).put("activatedReady",activatedReady).put("guestPrivate",guestPrivate).put("physicalLoadCommand",gestureCommand).put("framesPublished",framesPublished).put("registryPeak",registryPeak).put("nativeResolved",nativeResolved).put("nativeRejected",nativeRejected).put("held",held).put("decoderGenerations",decoderGenerations).put("canceled",canceled).put("peakFrames",peakFrames).put("peakPcm",peakPcm).put("domEvents",new JSONArray(domEvents)).put("closedReason",closedReason).put("staleRejected",staleRejected).put("frameId",frameId).put("framePtsUs",framePts).put("selectedFrameAgeUs",frameAgeUs).put("maxSelectedFrameAgeUs",maxFrameAgeUs).put("decodedVideoFrames",decodedVideoFrames).put("decodedAudioSamples",decodedAudioSamples).put("frameColor",frameColor).put("partialPending",partialPending);
    }
}
