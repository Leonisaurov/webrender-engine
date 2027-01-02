package com.aurora.runtime.smoketest;

import static com.aurora.runtime.smoketest.NativePortableMediaAdapter.*;
import android.app.Activity;
import android.app.Application;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Rect;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import com.aurora.runtime.NativeQuickJsRuntime;
import org.json.JSONObject;
import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.atomic.AtomicLong;

/** Isolated host-only pilot. Attaches to a REAL browser tab only on the exact
 * owned fixture URL. Never installs a JS/media factory or guest API. Reflection
 * is confined to this instrumentation seam, not production code. */
final class NativeBrowserMediaHost implements AutoCloseable,Application.ActivityLifecycleCallbacks {
    static final String PAGE="http://127.0.0.1:4187/media/browser-player.html";
    interface OracleFactory { NativePortableMediaSession.Observer create(long targetTick)throws Exception; }
    final Activity activity;final Object tab;final FrameLayout viewport;final LinearLayout panel;
    final Button play,pause,forward,backward;final Screen screen;final TextView label;
    private final String bridge;
    private final OracleFactory oracles;
    private final Handler main=new Handler(Looper.getMainLooper());
    private final ScheduledThreadPoolExecutor worker=new ScheduledThreadPoolExecutor(1);
    private final AtomicBoolean closed=new AtomicBoolean(),framePosted=new AtomicBoolean();
    private static final class Draw{final Bitmap bitmap;final long epoch;Draw(Bitmap b,long e){bitmap=b;epoch=e;}}
    private final AtomicReference<Draw> pendingFrame=new AtomicReference<>();
    private final AtomicLong uiEpoch=new AtomicLong(1);private long playerEpoch=1;
    private final ArrayList<String> events=new ArrayList<>();
    private volatile NativeIndexedMediaHttp http;
    private NativeQuickJsRuntime rt;
    private PortableHttpMediaInstrumentation.Indexed index;
    private NativePortableMediaSession player;
    private NativeIndexedMediaHttp.Ticket ticket;
    private int next;private boolean wanted,lastWaiting;
    volatile boolean released,physicalGestureSeen,partialPending,staleRejected;
    volatile String state="idle",failure="";
    volatile long positionUs;
    volatile int peakFrames,peakPcmTicks,admitted,decoderGenerations,canceledTransfers;
    volatile int screenshotsDrawn;
    NativeBrowserMediaHost(Activity activity,String bridge,OracleFactory oracles)throws Exception{
        require(Looper.myLooper()==Looper.getMainLooper(),"host UI owner");this.activity=activity;this.bridge=bridge;this.oracles=oracles;
        tab=field(activity,"activeTab");require(tab!=null&&PAGE.equals(field(tab,"address")),"pilot requires exact owned page");
        viewport=(FrameLayout)field(tab,"viewportFrame");require(viewport.isAttachedToWindow(),"actual browser tab viewport attached");
        panel=new LinearLayout(activity);panel.setOrientation(LinearLayout.VERTICAL);panel.setBackgroundColor(0xff111827);panel.setPadding(dp(8),dp(4),dp(8),dp(4));panel.setContentDescription("Native portable media test host");
        label=new TextView(activity);label.setTextColor(0xffffffff);label.setText("Native media pilot · idle");panel.addView(label,new LinearLayout.LayoutParams(-1,dp(30)));
        screen=new Screen(activity);panel.addView(screen,new LinearLayout.LayoutParams(-1,0,1));
        LinearLayout controls=new LinearLayout(activity);controls.setOrientation(LinearLayout.HORIZONTAL);panel.addView(controls,new LinearLayout.LayoutParams(-1,dp(48)));
        play=button(controls,"Play","Native media play",this::requestPlay);pause=button(controls,"Pause","Native media pause",this::requestPause);forward=button(controls,"4.4s","Native media seek forward",()->requestSeek(4400000));backward=button(controls,"2.4s","Native media seek backward",()->requestSeek(2400000));
        viewport.addView(panel,new FrameLayout.LayoutParams(-1,dp(230),Gravity.BOTTOM));panel.setElevation(dp(16));
        activity.getApplication().registerActivityLifecycleCallbacks(this);
        worker.setRemoveOnCancelPolicy(true);worker.scheduleWithFixedDelay(this::tickSafe,0,16,TimeUnit.MILLISECONDS);
        main.post(ownerWatch);
    }
    static Object field(Object object,String name)throws Exception{Field f=object.getClass().getDeclaredField(name);f.setAccessible(true);return f.get(object);}
    private int dp(int value){return Math.round(value*activity.getResources().getDisplayMetrics().density);}
    private Button button(LinearLayout controls,String text,String desc,Runnable action){
        Button b=new Button(activity);b.setText(text);b.setTextSize(11);b.setPadding(0,0,0,0);b.setMinWidth(0);b.setMinimumWidth(0);b.setContentDescription(desc);
        AtomicBoolean gesture=new AtomicBoolean();
        b.setOnTouchListener((v,event)->{if(event.getAction()==MotionEvent.ACTION_DOWN)gesture.set(false);else if(event.getAction()==MotionEvent.ACTION_UP)gesture.set(true);else if(event.getAction()==MotionEvent.ACTION_CANCEL)gesture.set(false);return false;});
        b.setOnClickListener(v->{if(!closed.get()&&gesture.getAndSet(false)){physicalGestureSeen=true;action.run();}else record("gesture-required");});
        controls.addView(b,new LinearLayout.LayoutParams(0,-1,1));return b;
    }
    private final Runnable ownerWatch=new Runnable(){public void run(){
        if(closed.get())return;
        try{if(activity.isFinishing()||activity.isDestroyed()||field(activity,"activeTab")!=tab||Boolean.TRUE.equals(field(tab,"closed"))||!PAGE.equals(field(tab,"address"))||!viewport.isAttachedToWindow()){close();return;}}
        catch(Exception e){close();return;}
        main.postDelayed(this,30);
    }};
    synchronized void record(String e){if(events.size()<160)events.add(e);}
    synchronized List<String> events(){return new ArrayList<>(events);}
    private void transition(String nextState,String event){
        if(closed.get())return;state=nextState;if(event!=null)record(event);
        main.post(()->{if(!closed.get())label.setText("Native media pilot · "+state+" · "+String.format(java.util.Locale.ROOT,"%.2f s",positionUs/1e6));});
    }
    private void execute(Runnable r){if(!closed.get())try{worker.execute(r);}catch(java.util.concurrent.RejectedExecutionException ignored){}}
    private void requestPlay(){execute(()->{try{
        if(closed.get())return;
        wanted=true;
        if(player==null){transition("opening","loadstart");http=new NativeIndexedMediaHttp(4187);if(closed.get()){http.close();return;}rt=new NativeQuickJsRuntime();rt.evaluate(bridge,"native-visible-bridge.js",3000);index=new PortableHttpMediaInstrumentation.Indexed(rt,http);
            if(closed.get())return;record("loadedmetadata");openAt(0);if(closed.get())return;record("canplay");
        }
        player.play();transition("playing","play");record("playing");
    }catch(Throwable e){fail(e);}});}
    private void requestPause(){execute(()->{try{if(player==null||closed.get())return;wanted=false;player.pause();positionUs=player.positionUs();transition("paused","pause");}catch(Throwable e){fail(e);}});}
    private void requestSeek(long us){
        long epoch=uiEpoch.incrementAndGet();NativeIndexedMediaHttp transport=http;if(transport!=null)transport.cancelGeneration();
        execute(()->{try{if(index==null||closed.get()||epoch!=uiEpoch.get())return;playerEpoch=epoch;boolean resume=wanted;transition("seeking","seeking");
            if(ticket!=null){try{http.finish(ticket);}catch(java.util.concurrent.CancellationException e){staleRejected=true;}ticket=null;}
            partialPending=false;closePlayer();openAt(us);if(closed.get())return;positionUs=player.positionUs();record("seeked");if(resume){player.play();transition("playing","playing");}else transition("paused",null);
        }catch(Throwable e){fail(e);}});
    }
    private void openAt(long target)throws Exception{
        JSONObject position=index.locate(target);int first=position.getInt("first"),last=position.getInt("last");long tick=position.getLong("targetTick");
        JSONObject p=index.get(first);if(closed.get())return;
        player=new NativePortableMediaSession(rt,p,tick,index.durationUs,oracles.create(tick));decoderGenerations++;
        player.admit(p,first==index.segments.length()-1);for(int i=first+1;i<=last;i++){JSONObject q=index.get(i);if(closed.get())return;player.admit(q,i==index.segments.length()-1);}
        next=last+1;positionUs=player.positionUs();lastWaiting=false;updateFrame();
    }
    private void tickSafe(){if(closed.get())return;try{tick();}catch(java.util.concurrent.CancellationException e){if(!closed.get())staleRejected=true;}catch(Throwable e){fail(e);}}
    private void tick()throws Exception{
        if(player==null)return;player.pump();positionUs=player.positionUs();peakFrames=Math.max(peakFrames,player.highFrames);peakPcmTicks=Math.max(peakPcmTicks,player.highPcmTicks);admitted=player.admissions;updateFrame();
        if(ticket!=null){partialPending=ticket.firstByte.getCount()==0&&!http.ready(ticket);if(http.ready(ticket)){NativeIndexedMediaHttp.Ticket t=ticket;ticket=null;partialPending=false;
            try{JSONObject p=index.plan(next,t);if(closed.get())return;player.admit(p,next==index.segments.length()-1);next++;}
            catch(java.util.concurrent.CancellationException cancelled){staleRejected=true;return;}
        }}
        if(player.ended()){if(!state.equals("ended")){wanted=false;transition("ended","ended");}return;}
        if(player.waiting()&&!lastWaiting){lastWaiting=true;transition("waiting","waiting");}
        if(!player.waiting()&&lastWaiting){lastWaiting=false;transition(wanted?"playing":"paused",wanted?"playing":null);}
        if(wanted&&ticket==null&&next<index.segments.length()&&player.canAdmit())ticket=index.start(next);
    }
    private void updateFrame(){
        Bitmap b=player.frame();if(b==null)return;if(closed.get()){b.recycle();return;}
        Draw old=pendingFrame.getAndSet(new Draw(b,playerEpoch));if(old!=null)old.bitmap.recycle();
        if(framePosted.compareAndSet(false,true))main.post(this::deliverFrame);
    }
    private void deliverFrame(){
        Draw b=pendingFrame.getAndSet(null);framePosted.set(false);
        if(b!=null){if(closed.get()||b.epoch!=uiEpoch.get())b.bitmap.recycle();else screen.replace(b.bitmap);}
        if(pendingFrame.get()!=null&&framePosted.compareAndSet(false,true))main.post(this::deliverFrame);
    }
    private void closePlayer(){if(player!=null){player.close();require(player.released(),"native host player cleanup");player=null;}}
    private void fail(Throwable e){if(closed.get())return;failure=e.toString();transition("error","error");close();}
    @Override public void close(){
        if(!closed.compareAndSet(false,true))return;
        NativeIndexedMediaHttp h=http;if(h!=null){h.cancelGeneration();canceledTransfers=h.canceled;}
        main.post(()->{main.removeCallbacks(ownerWatch);activity.getApplication().unregisterActivityLifecycleCallbacks(this);viewport.removeView(panel);Draw p=pendingFrame.getAndSet(null);if(p!=null)p.bitmap.recycle();screen.clear();});
        worker.execute(()->{try{closePlayer();if(http!=null){canceledTransfers=http.canceled;http.close();http=null;}if(rt!=null){rt.close();rt=null;}record("emptied");released=true;state="disposed";}finally{worker.shutdown();}});
    }
    final class Screen extends View{
        Bitmap bitmap;volatile int draws;Screen(Activity a){super(a);setBackgroundColor(0xff000000);}
        void replace(Bitmap b){if(bitmap!=null)bitmap.recycle();bitmap=b;invalidate();}
        void clear(){if(bitmap!=null){bitmap.recycle();bitmap=null;}}
        @Override protected void onDraw(Canvas c){super.onDraw(c);if(bitmap!=null){c.drawBitmap(bitmap,null,new Rect(0,0,getWidth(),getHeight()),new Paint());draws++;screenshotsDrawn=draws;}}
    }
    @Override public void onActivityPaused(Activity a){if(a==activity)close();}
    @Override public void onActivityDestroyed(Activity a){if(a==activity)close();}
    @Override public void onActivityCreated(Activity a,Bundle b){}
    @Override public void onActivityStarted(Activity a){}
    @Override public void onActivityResumed(Activity a){}
    @Override public void onActivityStopped(Activity a){}
    @Override public void onActivitySaveInstanceState(Activity a,Bundle b){}
}
